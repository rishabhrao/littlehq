// Little HQ window capture helper (ScreenCaptureKit).
// Launched only by the Little HQ desktop app so the Screen Recording permission belongs to Little HQ.
//   littlehq-capture list                      -> JSON array of Google Chrome windows
//   littlehq-capture stream <windowID> <fps> <maxWidth>
//        -> repeated [4-byte big-endian length][JPEG bytes] on stdout; exits when stdin closes
// Frames are never written to disk.
import Foundation
import ScreenCaptureKit
import CoreImage
import CoreMedia
import AppKit
import ApplicationServices

setvbuf(stdout, nil, _IONBF, 0)
// Only the stream needs a window-server connection; input-free commands stay lightweight so they never disturb a running stream.
let arguments = CommandLine.arguments
if arguments.count > 1 && arguments[1] == "stream" { _ = NSApplication.shared; NSApp.setActivationPolicy(.prohibited) }
let output = FileHandle.standardOutput
nonisolated(unsafe) var retained: [AnyObject] = []

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

func chromeWindows() async throws -> [SCWindow] {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
    return content.windows.filter {
        $0.owningApplication?.bundleIdentifier == "com.google.Chrome" && $0.windowLayer == 0 && $0.frame.width > 240 && $0.frame.height > 180
    }
}

final class FrameWriter: NSObject, SCStreamOutput, SCStreamDelegate {
    let context = CIContext()
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid, let pixels = sampleBuffer.imageBuffer else { return }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let raw = attachments.first?[.status] as? Int, let status = SCFrameStatus(rawValue: raw), status != .complete { return }
        let image = CIImage(cvPixelBuffer: pixels)
        let options: [CIImageRepresentationOption: Any] = [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.86]
        guard let jpeg = context.jpegRepresentation(of: image, colorSpace: colorSpace, options: options) else { return }
        var length = UInt32(jpeg.count).bigEndian
        output.write(Data(bytes: &length, count: 4) + jpeg)
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) { fail("stream-stopped: \(error.localizedDescription)") }
}

// Posts owner input to one Chrome window. Needs Accessibility permission.
func deliver(_ words: [Substring], window: SCWindow) {
    guard AXIsProcessTrusted() else { FileHandle.standardError.write("accessibility-required\n".data(using: .utf8)!); return }
    guard let pid = window.owningApplication?.processID, let command = words.first else { return }
    let source = CGEventSource(stateID: .hidSystemState)
    switch command {
    case "click":
        guard words.count >= 3, let u = Double(words[1]), let v = Double(words[2]) else { return }
        let point = CGPoint(x: window.frame.minX + window.frame.width * min(max(u, 0), 1), y: window.frame.minY + window.frame.height * min(max(v, 0), 1))
        NSRunningApplication(processIdentifier: pid)?.activate()
        usleep(120_000)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(30_000)
        }
    case "type":
        let text = words.dropFirst().joined(separator: " ").replacingOccurrences(of: "\\s", with: " ")
        for character in text {
            let units = Array(String(character).utf16)
            for down in [true, false] {
                let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
                event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                event?.postToPid(pid)
            }
        }
    case "key":
        guard words.count >= 2, let code = CGKeyCode(words[1]) else { return }
        var flags = CGEventFlags()
        let modifiers = words.count > 2 ? String(words[2]) : ""
        if modifiers.contains("cmd") { flags.insert(.maskCommand) }
        if modifiers.contains("shift") { flags.insert(.maskShift) }
        if modifiers.contains("alt") { flags.insert(.maskAlternate) }
        if modifiers.contains("ctrl") { flags.insert(.maskControl) }
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
            event?.flags = flags
            event?.postToPid(pid)
        }
    default: break
    }
}

func run() async {
    guard arguments.count >= 2 else { fail("usage: littlehq-capture list | stream <windowID> <fps> <maxWidth>") }
    do {
        switch arguments[1] {
        case "list":
            let windows = try await chromeWindows().map { window -> [String: Any] in
                ["id": Int(window.windowID), "title": window.title ?? "Google Chrome", "width": Int(window.frame.width), "height": Int(window.frame.height), "on_screen": window.isOnScreen]
            }
            output.write(try JSONSerialization.data(withJSONObject: windows))
            exit(0)
        case "stream":
            guard arguments.count >= 5, let id = UInt32(arguments[2]), let fps = Int32(arguments[3]), let maxWidth = Double(arguments[4]) else { fail("bad stream arguments") }
            guard let window = try await chromeWindows().first(where: { $0.windowID == id }) else { fail("window-gone") }
            let filter = SCContentFilter(desktopIndependentWindow: window)
            let configuration = SCStreamConfiguration()
            let pixelScale = Double(filter.pointPixelScale)
            let scale = min(1.0, maxWidth / (Double(filter.contentRect.width) * pixelScale))
            configuration.width = max(2, Int(Double(filter.contentRect.width) * pixelScale * scale))
            configuration.height = max(2, Int(Double(filter.contentRect.height) * pixelScale * scale))
            configuration.minimumFrameInterval = CMTime(value: 1, timescale: max(1, min(30, fps)))
            configuration.queueDepth = 3
            configuration.showsCursor = true
            configuration.pixelFormat = kCVPixelFormatType_32BGRA
            // Streams need a window-server connection; stay invisible (no Dock icon).
            let writer = FrameWriter()
            let stream = SCStream(filter: filter, configuration: configuration, delegate: writer)
            try stream.addStreamOutput(writer, type: .screen, sampleHandlerQueue: DispatchQueue(label: "littlehq.capture.frames"))
            try await stream.startCapture()
            retained = [stream, writer]
            // stdin: one input command per line (click u v | type text | key code mods); EOF ends capture.
            DispatchQueue.global().async { while let line = readLine() { deliver(line.split(separator: " "), window: window) }; exit(0) }
        case "trusted":
            // Prompts once for Accessibility; input forwarding needs it (capture permission is separate).
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            output.write((AXIsProcessTrustedWithOptions(options) ? "true" : "false").data(using: .utf8)!)
            exit(0)
        default:
            fail("unknown command")
        }
    } catch {
        fail("capture-unavailable: \(error.localizedDescription)")
    }
}

Task { await run() }
dispatchMain()
