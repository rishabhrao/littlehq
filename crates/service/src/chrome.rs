use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{sync::Mutex,time::{SystemTime,UNIX_EPOCH}};

// In-memory relay for the Chrome TV. The desktop app (which owns the Screen Recording
// permission) polls `control`, runs the capture helper, and pushes window lists and frames here.
// Nothing is written to disk; the latest frame is dropped when capture stops.
#[derive(Clone,Default,Serialize,Deserialize)]
pub struct Control {pub wanted:bool,pub window:Option<u32>,pub list_requested:bool,pub fps:u32,#[serde(default)]pub inputs:Vec<Value>}
#[derive(Default)]
struct Inner {control:Control,windows:Value,status:String,error:Option<String>,app_seen:u128,frame:Option<Vec<u8>>,frame_at:u128}
#[derive(Default)]
pub struct Relay {inner:Mutex<Inner>}

fn now()->u128{SystemTime::now().duration_since(UNIX_EPOCH).map(|d|d.as_millis()).unwrap_or_default()}

impl Relay {
    pub fn view(&self)->Value{
        let inner=self.inner.lock().unwrap();
        serde_json::json!({"app_connected":now().saturating_sub(inner.app_seen)<4000,"wanted":inner.control.wanted,"window":inner.control.window,"windows":if inner.windows.is_null(){Value::Array(vec![])}else{inner.windows.clone()},"status":inner.status,"error":inner.error,"frame_at":inner.frame_at,"listing":inner.control.list_requested})
    }
    pub fn request_list(&self){let mut inner=self.inner.lock().unwrap();inner.control.list_requested=true;inner.error=None}
    pub fn start(&self,window:u32){let mut inner=self.inner.lock().unwrap();inner.control=Control{wanted:true,window:Some(window),list_requested:false,fps:10,inputs:Vec::new()};inner.error=None;inner.status="starting".into()}
    pub fn stop(&self){let mut inner=self.inner.lock().unwrap();inner.control.wanted=false;inner.control.window=None;inner.frame=None;inner.frame_at=0;inner.status="stopped".into()}
    pub fn control(&self)->Control{let mut inner=self.inner.lock().unwrap();inner.app_seen=now();let control=inner.control.clone();inner.control.inputs.clear();control}
    // Owner input for the mirrored window; only accepted while mirroring, bounded, and handed to the app once.
    pub fn input(&self,event:Value)->bool{let mut inner=self.inner.lock().unwrap();if !inner.control.wanted||inner.control.inputs.len()>=64{return false}inner.control.inputs.push(event);true}
    pub fn windows(&self,list:Value){let mut inner=self.inner.lock().unwrap();inner.windows=list;inner.control.list_requested=false}
    pub fn status(&self,status:&str,error:Option<String>){let mut inner=self.inner.lock().unwrap();inner.status=status.chars().take(40).collect();inner.error=error.map(|text|text.chars().take(400).collect());if inner.error.is_some(){inner.control.list_requested=false}}
    pub fn frame(&self,bytes:Vec<u8>){let mut inner=self.inner.lock().unwrap();if inner.control.wanted{inner.frame=Some(bytes);inner.frame_at=now();inner.status="live".into()}}
    pub fn latest(&self)->Option<Vec<u8>>{self.inner.lock().unwrap().frame.clone()}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_are_dropped_when_capture_stops_and_ignored_when_unwanted(){
        let relay=Relay::default();
        relay.frame(vec![1,2,3]);assert!(relay.latest().is_none());
        relay.start(42);relay.frame(vec![1,2,3]);assert_eq!(relay.latest(),Some(vec![1,2,3]));assert_eq!(relay.control().window,Some(42));
        relay.stop();assert!(relay.latest().is_none());assert!(!relay.control().wanted);
    }
}
