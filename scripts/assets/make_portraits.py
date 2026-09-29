"""Render 256 px head portraits of the bundled people for the owner picker. Run: blender -b --factory-startup --python make_portraits.py -- <people-dir> <out-dir>"""
import bpy, sys, os, math
src, out = sys.argv[sys.argv.index("--")+1:][:2]
os.makedirs(out, exist_ok=True)
for f in sorted(os.listdir(src)):
    if not f.endswith(".glb"): continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(src,f))
    for mat in bpy.data.materials:
        cut = any(k in mat.name.lower() for k in ("eyebrow","eyelash","hair","short0","bob0","braid","ponytail","long0","afro"))
        if not cut and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    for link in list(node.inputs["Alpha"].links): mat.node_tree.links.remove(link)
                    node.inputs["Alpha"].default_value = 1.0
        if hasattr(mat, "surface_render_method"): mat.surface_render_method = "DITHERED"
        if hasattr(mat, "blend_method"): mat.blend_method = "HASHED" if cut else "OPAQUE"
    # head height from the highest vertex
    top = max((o.matrix_world @ v.co).z for o in bpy.context.scene.objects if o.type=="MESH" for v in o.data.vertices)
    scene = bpy.context.scene
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scene.collection.objects.link(cam)
    cam.data.lens = 85; cam.location = (0, -1.25, top - .14); cam.rotation_euler = (math.radians(90), 0, 0); scene.camera = cam
    for loc, energy in (((1.2,-1.2,top+.4), 90), ((-1.3,-.8,top), 45), ((0,1,top+.5), 60)):
        light = bpy.data.objects.new("l", bpy.data.lights.new("l", "AREA")); light.data.energy = energy; light.data.size = 1.2; light.location = loc
        light.rotation_euler = ((cam.location.x-loc[0])*0, 0, 0); scene.collection.objects.link(light)
        c = light.constraints.new("TRACK_TO"); c.target = cam; c.track_axis = "TRACK_NEGATIVE_Z"; c.up_axis = "UP_Y"
        c.target = None; light.rotation_euler = (math.atan2(math.hypot(loc[0],loc[1]+0), top-loc[2]+1e-3)*0 + math.radians(60), 0, math.atan2(loc[0], -loc[1]))
    world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.78, 0.8, 0.76, 1); world.node_tree.nodes["Background"].inputs[1].default_value = .7
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = 256; scene.render.image_settings.file_format = "JPEG"; scene.render.image_settings.quality = 88
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.render.filepath = os.path.join(out, f.replace(".glb", ".jpg")); bpy.ops.render.render(write_still=True); print("PORTRAIT", scene.render.filepath)
