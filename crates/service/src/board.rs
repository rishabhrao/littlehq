use crate::store::{private_write,Store};
use anyhow::{Context,Result};
use serde::Serialize;
use std::{fs,path::PathBuf,sync::Mutex};
use uuid::Uuid;

const TEMPLATE:&str="# World Backlog\n\nTasks here belong to this office. Edit this Markdown file directly or use the board in Little HQ.\n\n## In Progress\n\n## Planned\n\n## Completed\n";
const SECTIONS:[(&str,&str);3]=[("in_progress","## In Progress"),("planned","## Planned"),("completed","## Completed")];

#[derive(Serialize)]pub struct Task {pub id:String,pub title:String,pub state:String,pub notes:String}
#[derive(Serialize)]pub struct Board {pub path:String,pub tasks:Vec<Task>}
pub struct Boards {lock:Mutex<()>}
impl Boards {
    pub fn new()->Self{Self{lock:Mutex::new(())}}
    fn path(store:&Store,world:&str)->Result<PathBuf>{
        store.world(world)?;
        Ok(store.root.join("worlds").join(world).join("Backlog.md"))
    }
    fn read(path:&PathBuf)->Result<String>{
        if !path.exists(){private_write(path,TEMPLATE.as_bytes())?}
        Ok(fs::read_to_string(path)?)
    }
    pub fn board(&self,store:&Store,world:&str)->Result<Board>{
        let _guard=self.lock.lock().unwrap();
        let path=Self::path(store,world)?;let source=Self::read(&path)?;
        Ok(Board{path:path.to_string_lossy().into_owned(),tasks:parse(&source)})
    }
    pub fn add(&self,store:&Store,world:&str,title:&str)->Result<Task>{
        let _guard=self.lock.lock().unwrap();
        let title=title.trim();
        anyhow::ensure!(!title.is_empty()&&title.len()<=240&&!title.contains(['\n','\r']),"Task title must be one line of at most 240 characters");
        let path=Self::path(store,world)?;let mut source=Self::read(&path)?;
        let id=Uuid::new_v4().simple().to_string()[..8].to_owned();
        let date=chrono::Local::now().format("%Y-%m-%d");
        let block=format!("- [ ] {title}\n  ➕ {date} 🔗 {id}\n\n");
        insert_at_section(&mut source,"planned",&block)?;
        private_write(&path,source.as_bytes())?;
        Ok(Task{id,title:title.into(),state:"planned".into(),notes:String::new()})
    }
    pub fn move_task(&self,store:&Store,world:&str,id:&str,state:&str)->Result<Task>{
        let _guard=self.lock.lock().unwrap();
        anyhow::ensure!(SECTIONS.iter().any(|(key,_)|*key==state),"Invalid task state");
        anyhow::ensure!(id.len()==8&&id.chars().all(|c|c.is_ascii_hexdigit()),"Invalid task ID");
        let path=Self::path(store,world)?;let source=Self::read(&path)?;
        let mut lines:Vec<String>=source.split_inclusive('\n').map(str::to_owned).collect();
        let mut start=None;let mut end=lines.len();
        for i in 0..lines.len(){
            if lines[i].starts_with("- ["){
                if let Some(previous)=start {end=i;start=Some(previous);break}
                let next=lines.get(i+1).map(String::as_str).unwrap_or("");
                if extract_id(next).as_deref()==Some(id){start=Some(i)}
            } else if start.is_some()&&lines[i].starts_with("## "){end=i;break}
        }
        let start=start.context("Task not found")?;
        while end>start+2&&lines[end-1].trim().is_empty(){end-=1}
        let mut block=lines.drain(start..end).collect::<String>();
        let marker=match state {"planned"=>"- [ ] ","in_progress"=>"- [/] ",_=>"- [x] "};
        let first_end=block.find('\n').unwrap_or(block.len());
        let title=block[..first_end].get(6..).context("Malformed task")?.to_owned();
        block.replace_range(..6,marker);
        let mut result=lines.concat();
        if !block.ends_with('\n'){block.push('\n')}
        insert_at_section(&mut result,state,&format!("{block}\n"))?;
        private_write(&path,result.as_bytes())?;
        Ok(Task{id:id.into(),title,state:state.into(),notes:String::new()})
    }
}
fn extract_id(line:&str)->Option<String>{line.split('🔗').nth(1)?.split_whitespace().next().map(str::to_owned)}
fn parse(source:&str)->Vec<Task>{
    let mut section="planned";let mut tasks:Vec<Task>=Vec::new();
    for line in source.lines(){
        if let Some((key,_))=SECTIONS.iter().find(|(_,heading)|line.trim()==*heading){section=key}
        else if line.starts_with("- [")&&line.len()>=6&&line.as_bytes()[4]==b']'{
            let state=match &line[3..4]{"x"|"X"=>"completed","/"=>"in_progress",_=>section};
            tasks.push(Task{id:String::new(),title:line[6..].to_owned(),state:state.into(),notes:String::new()});
        }else if let Some(task)=tasks.last_mut(){
            if task.id.is_empty(){if let Some(id)=extract_id(line){task.id=id;continue}}
            task.notes.push_str(line);task.notes.push('\n');
        }
    }
    tasks.into_iter().filter(|t|!t.id.is_empty()).collect()
}
fn insert_at_section(source:&mut String,state:&str,block:&str)->Result<()> {
    let heading=SECTIONS.iter().find(|(key,_)|*key==state).map(|(_,h)|*h).context("Unknown task section")?;
    let index=source.find(heading).context("Board is missing a required section")?+heading.len();
    let after=&source[index..];
    let offset=after.find('\n').map(|n|n+1).unwrap_or(0);
    source.insert_str(index+offset,&format!("\n{block}"));
    Ok(())
}

#[cfg(test)]mod tests{
    use super::*;
    #[test]fn move_keeps_notes_and_other_tasks(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let one=boards.add(&store,&world.id,"First task").unwrap();let two=boards.add(&store,&world.id,"Second task").unwrap();
        let path=Boards::path(&store,&world.id).unwrap();let source=fs::read_to_string(&path).unwrap();
        fs::write(&path,source.replace(&format!("🔗 {}\n",one.id),&format!("🔗 {}\n\n  Detailed notes stay here.\n",one.id))).unwrap();
        boards.move_task(&store,&world.id,&one.id,"in_progress").unwrap();
        let board=boards.board(&store,&world.id).unwrap();
        assert_eq!(board.tasks.len(),2);assert!(board.tasks.iter().any(|t|t.id==one.id&&t.state=="in_progress"&&t.notes.contains("Detailed notes")));
        assert!(board.tasks.iter().any(|t|t.id==two.id&&t.state=="planned"));
    }
}
