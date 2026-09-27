use crate::store::{private_write,Store};
use anyhow::{Context,Result};
use serde::Serialize;
use std::{fs,path::PathBuf,sync::Mutex};
use uuid::Uuid;

const SECTIONS:[(&str,&str);3]=[("in_progress","## In Progress"),("planned","## Planned"),("completed","## Completed")];
#[derive(Serialize)]pub struct Task {pub id:String,pub title:String,pub state:String,pub notes:String,pub group:Option<String>,pub priority:Option<String>}
#[derive(Clone,Serialize)]pub struct Group {pub id:String,pub name:String}
#[derive(Serialize)]pub struct Board {pub path:String,pub archive_path:String,pub tasks:Vec<Task>,pub groups:Vec<Group>,pub warnings:Vec<String>}
#[derive(Serialize)]pub struct BoardPaths {pub active:String,pub archive:String}
pub struct Boards {lock:Mutex<()>}
impl Boards {
    pub fn new()->Self{Self{lock:Mutex::new(())}}
    fn lock_file(store:&Store,world:&str)->Result<fs::File>{
        use std::os::unix::fs::OpenOptionsExt;
        store.world(world)?;
        let path=store.root.join("worlds").join(world).join(".board.lock");
        let file=fs::OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(path)?;
        file.lock()?;
        Ok(file)
    }
    fn path(store:&Store,world:&str)->Result<PathBuf>{store.world(world)?;Ok(store.root.join("worlds").join(world).join("Backlog.md"))}
    fn archive_path(store:&Store,world:&str)->Result<PathBuf>{store.world(world)?;Ok(store.root.join("worlds").join(world).join("Backlog.completed.md"))}
    pub fn paths(store:&Store,world:&str)->Result<BoardPaths>{
        Ok(BoardPaths{active:Self::path(store,world)?.to_string_lossy().into_owned(),archive:Self::archive_path(store,world)?.to_string_lossy().into_owned()})
    }
    fn read(path:&PathBuf,initial:&str)->Result<String>{if !path.exists(){private_write(path,initial.as_bytes())?}Ok(fs::read_to_string(path)?)}
    fn template(store:&Store,world:&str)->Result<String>{
        let name=store.world(world)?.name;
        Ok(format!("---\nproject: littlehq-{}\n---\n\n# {} Backlog\n\nCompleted tasks archived in [[Backlog.completed]].\n\n## In Progress\n\n## Planned\n\n# 🗂\n\n- Office 🗂 hqrt\n",&world[..8],name.replace(['\n','\r']," ")))
    }
    fn archive_template()->&'static str{"# Completed work\n\n## Completed\n"}
    pub fn board(&self,store:&Store,world:&str)->Result<Board>{
        let _guard=self.lock.lock().unwrap();
        let _file=Self::lock_file(store,world)?;
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let active=Self::read(&path,&Self::template(store,world)?)?;
        let completed=Self::read(&archive,Self::archive_template())?;
        ensure_unique_ids_with_locations(&active,&path,&completed,&archive)?;
        let mut tasks=parse(&active);
        tasks.extend(parse(&completed));
        ensure_unique_ids(&tasks)?;
        let groups=parse_groups(&active);
        ensure_unique_groups(&groups,&tasks)?;
        let warnings=task_id_warnings(&active,"Backlog.md").into_iter().chain(task_id_warnings(&completed,"Backlog.completed.md")).collect();
        Ok(Board{path:path.to_string_lossy().into_owned(),archive_path:archive.to_string_lossy().into_owned(),tasks,groups,warnings})
    }
    pub fn add(&self,store:&Store,world:&str,title:&str)->Result<Task>{
        self.add_with_notes(store,world,title,"",None)
    }
    pub fn add_with_notes(&self,store:&Store,world:&str,title:&str,notes:&str,source_key:Option<&str>)->Result<Task>{
        self.add_task(store,world,title,notes,source_key,None,None)
    }
    pub fn add_with_details(&self,store:&Store,world:&str,title:&str,notes:&str,group:Option<&str>,priority:Option<&str>)->Result<Task>{
        self.add_task(store,world,title,notes,None,group,priority)
    }
    fn add_task(&self,store:&Store,world:&str,title:&str,notes:&str,source_key:Option<&str>,group:Option<&str>,priority:Option<&str>)->Result<Task>{
        let _guard=self.lock.lock().unwrap();
        let _file=Self::lock_file(store,world)?;
        let title=title.trim();
        anyhow::ensure!(!title.is_empty()&&title.len()<=240&&!title.contains(['\n','\r']),"Task title must be one line of at most 240 characters");
        anyhow::ensure!(notes.len()<=5000,"Task notes must be at most 5,000 characters");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let previous=Self::read(&path,&Self::template(store,world)?)?;
        let archived=Self::read(&archive,Self::archive_template())?;
        let existing:Vec<Task>=parse(&previous).into_iter().chain(parse(&archived)).collect();
        ensure_unique_ids(&existing)?;
        let groups=parse_groups(&previous);ensure_unique_groups(&groups,&existing)?;
        let group=group.unwrap_or("hqrt");
        anyhow::ensure!(groups.iter().any(|entry|entry.id==group),"Choose a registered board group");
        let priority_marker=priority.map(priority_marker).transpose()?;
        if let Some(source_key)=source_key {
            if let Some(task)=existing.iter().find(|t|t.notes.lines().find(|line|!line.trim().is_empty()).is_some_and(|line|line.trim()==source_key)) {
                return Ok(Task{id:task.id.clone(),title:task.title.clone(),state:task.state.clone(),notes:task.notes.clone(),group:task.group.clone(),priority:task.priority.clone()})
            }
        }
        let used:std::collections::HashSet<String>=existing.into_iter().map(|t|t.id).chain(groups.iter().map(|g|g.id.clone())).collect();
        let id=allocate_id(&used)?;
        let date=chrono::Local::now().format("%Y-%m-%d");
        let body=if notes.trim().is_empty(){String::new()}else{format!("\n{}\n",notes.trim().replace("\r\n","\n").lines().map(|line|format!("  {line}")).collect::<Vec<_>>().join("\n"))};
        let priority_field=priority_marker.map(|marker|format!(" {marker}")).unwrap_or_default();
        let block=format!("- [ ] {title}\n  🗂 {group}{priority_field} ➕ {date} 🔗 {id}\n{body}\n");
        let mut next=previous.clone();insert_at_section(&mut next,"planned",&block)?;
        save_if_unchanged(&path,&previous,&next)?;
        Ok(Task{id,title:title.into(),state:"planned".into(),notes:notes.into(),group:Some(group.into()),priority:priority.map(str::to_owned)})
    }
    pub fn add_group(&self,store:&Store,world:&str,name:&str)->Result<Group>{
        let _guard=self.lock.lock().unwrap();let _file=Self::lock_file(store,world)?;
        let name=name.trim();anyhow::ensure!(!name.is_empty()&&name.len()<=60&&!name.contains(['\n','\r','🗂']),"Group name must be one line of at most 60 characters");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let previous=Self::read(&path,&Self::template(store,world)?)?;
        let archived=Self::read(&archive,Self::archive_template())?;
        let tasks:Vec<Task>=parse(&previous).into_iter().chain(parse(&archived)).collect();ensure_unique_ids(&tasks)?;
        let groups=parse_groups(&previous);ensure_unique_groups(&groups,&tasks)?;
        if let Some(existing)=groups.iter().find(|group|group.name.eq_ignore_ascii_case(name)){return Ok(existing.clone())}
        anyhow::ensure!(previous.lines().any(|line|line.trim()=="# 🗂"),"Board group register is missing");
        let used:std::collections::HashSet<String>=tasks.into_iter().map(|t|t.id).chain(groups.into_iter().map(|g|g.id)).collect();
        let group=Group{id:allocate_id(&used)?,name:name.into()};
        let next=format!("{}\n- {} 🗂 {}\n",previous.trim_end(),group.name,group.id);
        save_if_unchanged(&path,&previous,&next)?;Ok(group)
    }
    pub fn set_metadata(&self,store:&Store,world:&str,id:&str,group:&str,priority:Option<&str>)->Result<Task>{
        let _guard=self.lock.lock().unwrap();let _file=Self::lock_file(store,world)?;
        anyhow::ensure!(id.len()==4&&id.chars().all(|c|c.is_ascii_alphanumeric()),"Invalid task ID");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let active=Self::read(&path,&Self::template(store,world)?)?;let completed=Self::read(&archive,Self::archive_template())?;
        let tasks:Vec<Task>=parse(&active).into_iter().chain(parse(&completed)).collect();ensure_unique_ids(&tasks)?;
        let groups=parse_groups(&active);ensure_unique_groups(&groups,&tasks)?;
        anyhow::ensure!(groups.iter().any(|entry|entry.id==group),"Choose a registered board group");
        let marker=priority.map(priority_marker).transpose()?;
        let (target,previous)=if parse(&active).iter().any(|task|task.id==id){(&path,&active)}else if parse(&completed).iter().any(|task|task.id==id){(&archive,&completed)}else{anyhow::bail!("Task not found")};
        let (_,block,_)=extract_block(previous,id)?;
        let updated=rewrite_fields(&block,id,group,marker)?;
        let next=previous.replacen(&block,&updated,1);
        if next!=*previous {save_if_unchanged(target,previous,&next)?}
        parse(&next).into_iter().find(|task|task.id==id).context("Updated task could not be read")
    }
    pub fn set_title(&self,store:&Store,world:&str,id:&str,expected:&str,title:&str)->Result<Task>{
        let _guard=self.lock.lock().unwrap();let _file=Self::lock_file(store,world)?;
        let title=title.trim();
        anyhow::ensure!(!title.is_empty()&&title.len()<=240&&!title.contains(['\n','\r']),"Task title must be one line of at most 240 characters");
        anyhow::ensure!(id.len()==4&&id.chars().all(|c|c.is_ascii_alphanumeric()),"Invalid task ID");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let active=Self::read(&path,&Self::template(store,world)?)?;let completed=Self::read(&archive,Self::archive_template())?;
        ensure_unique_ids(&parse(&active).into_iter().chain(parse(&completed)).collect::<Vec<_>>())?;
        let (target,previous)=if parse(&active).iter().any(|task|task.id==id){(&path,&active)}else if parse(&completed).iter().any(|task|task.id==id){(&archive,&completed)}else{anyhow::bail!("Task not found")};
        let current=parse(previous).into_iter().find(|task|task.id==id).context("Task not found")?;
        anyhow::ensure!(current.title==expected,"Task title changed on disk; refresh before editing");
        let (_,block,_)=extract_block(previous,id)?;
        let line=block.lines().next().context("Malformed task")?;
        anyhow::ensure!(line.starts_with("- [")&&line.len()>=6,"Malformed task heading");
        let old_title=title_without_fields(&line[6..]);
        let suffix=&line[6+old_title.len()..];
        let replacement=format!("{}{}{}",&line[..6],title,suffix);
        let updated=block.replacen(line,&replacement,1);
        let next=previous.replacen(&block,&updated,1);
        if next!=*previous{save_if_unchanged(target,previous,&next)?}
        parse(&next).into_iter().find(|task|task.id==id).context("Updated task could not be read")
    }
    pub fn append_note(&self,store:&Store,world:&str,id:&str,note:&str)->Result<Task>{
        let _guard=self.lock.lock().unwrap();let _file=Self::lock_file(store,world)?;
        let note=note.trim();
        anyhow::ensure!(!note.is_empty()&&note.len()<=2000,"Context must be between 1 and 2,000 bytes");
        anyhow::ensure!(id.len()==4&&id.chars().all(|c|c.is_ascii_alphanumeric()),"Invalid task ID");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let active=Self::read(&path,&Self::template(store,world)?)?;let completed=Self::read(&archive,Self::archive_template())?;
        ensure_unique_ids(&parse(&active).into_iter().chain(parse(&completed)).collect::<Vec<_>>())?;
        let (target,previous)=if parse(&active).iter().any(|task|task.id==id){(&path,&active)}else if parse(&completed).iter().any(|task|task.id==id){(&archive,&completed)}else{anyhow::bail!("Task not found")};
        let (_,block,_)=extract_block(previous,id)?;
        let context=note.replace("\r\n","\n").replace('\r',"\n").lines().map(|line|format!("  {line}\n")).collect::<String>();
        let updated=format!("{}\n  Owner context · {}\n{}",block.trim_end_matches('\n'),chrono::Local::now().format("%Y-%m-%d"),context);
        let next=previous.replacen(&block,&updated,1);
        anyhow::ensure!(next!=*previous,"Task block could not be updated");
        save_if_unchanged(target,previous,&next)?;
        parse(&next).into_iter().find(|task|task.id==id).context("Updated task could not be read")
    }
    pub fn link_source(&self,store:&Store,world:&str,id:&str,source:&str,labels:&str)->Result<Task>{
        let _guard=self.lock.lock().unwrap();
        let _file=Self::lock_file(store,world)?;
        anyhow::ensure!(id.len()==4&&id.chars().all(|c|c.is_ascii_alphanumeric()),"Invalid task ID");
        anyhow::ensure!(!source.contains(['\n','\r'])&&source.len()<=500,"Invalid source link");
        anyhow::ensure!(!labels.contains(['\n','\r'])&&labels.len()<=1500,"Invalid source numbers");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let active=Self::read(&path,&Self::template(store,world)?)?;
        let completed=Self::read(&archive,Self::archive_template())?;
        ensure_unique_ids(&parse(&active).into_iter().chain(parse(&completed)).collect::<Vec<_>>())?;
        let (target,previous)=if parse(&active).iter().any(|task|task.id==id){(path,active)}else if parse(&completed).iter().any(|task|task.id==id){(archive,completed)}else{anyhow::bail!("Task not found")};
        if let Some(existing)=parse(&previous).into_iter().find(|task|task.id==id&&task.notes.lines().any(|line|line.trim()==source)){return Ok(existing)}
        let (_,block,_)=extract_block(&previous,id)?;
        let linked=format!("{block}  \n  Linked Worklog evidence:\n  {source}\n  Proposals: {labels}\n");
        let next=previous.replacen(&block,&linked,1);
        anyhow::ensure!(next!=previous,"Task block could not be updated");
        save_if_unchanged(&target,&previous,&next)?;
        parse(&next).into_iter().find(|task|task.id==id).context("Linked task could not be read")
    }
    pub fn move_task(&self,store:&Store,world:&str,id:&str,state:&str)->Result<Task>{
        self.move_task_checked(store,world,id,state,None)
    }
    pub fn move_task_if_state(&self,store:&Store,world:&str,id:&str,expected:&str,state:&str)->Result<Task>{
        self.move_task_checked(store,world,id,state,Some(expected))
    }
    fn move_task_checked(&self,store:&Store,world:&str,id:&str,state:&str,expected:Option<&str>)->Result<Task>{
        let _guard=self.lock.lock().unwrap();
        let _file=Self::lock_file(store,world)?;
        anyhow::ensure!(SECTIONS.iter().any(|(key,_)|*key==state),"Invalid task state");
        anyhow::ensure!(id.len()==4&&id.chars().all(|c|c.is_ascii_alphanumeric()),"Invalid task ID");
        let path=Self::path(store,world)?;let archive=Self::archive_path(store,world)?;
        let original=Self::read(&path,&Self::template(store,world)?)?;
        let archived=Self::read(&archive,Self::archive_template())?;
        ensure_unique_ids(&parse(&original).into_iter().chain(parse(&archived)).collect::<Vec<_>>())?;
        let (source_path,source,target_path,target)=if parse(&original).iter().any(|t|t.id==id){
            (&path,&original,if state=="completed"{&archive}else{&path},if state=="completed"{&archived}else{&original})
        }else{(&archive,&archived,if state=="completed"{&archive}else{&path},if state=="completed"{&archived}else{&original})};
        if let Some(expected)=expected {
            let current=parse(source).into_iter().find(|task|task.id==id).context("Task not found")?;
            anyhow::ensure!(current.state==expected,"Task changed from {expected} to {}; refresh before moving it",current.state);
        }
        let (mut removed,mut block,title)=extract_block(source,id)?;
        let marker=match state {"planned"=>"- [ ] ","in_progress"=>"- [/] ",_=>"- [x] "};
        block.replace_range(..6,marker);
        if state=="completed"&& !block.contains('✅') {
            let date=chrono::Local::now().format("%Y-%m-%d");
            if let Some(start)=block.find(" 🔗"){block.insert_str(start,&format!(" ✅ {date}"))}
        }
        if state!="completed"{if let Some(start)=block.find(" ✅ "){let end=block[start..].find('\n').map(|n|start+n).unwrap_or(block.len());block.replace_range(start..end,"")}}
        if !block.ends_with('\n'){block.push('\n')}
        if source_path==target_path{
            insert_at_section(&mut removed,state,&format!("{block}\n"))?;
            save_if_unchanged(source_path,source,&removed)?;
        }else{
            let mut destination=target.clone();insert_at_section(&mut destination,state,&format!("{block}\n"))?;
            // Copy to the destination before removing from the source. An interrupted move can duplicate, but cannot lose the task.
            save_if_unchanged(target_path,target,&destination)?;
            save_if_unchanged(source_path,source,&removed)?;
        }
        parse(&fs::read_to_string(target_path)?).into_iter().find(|task|task.id==id).with_context(||format!("Moved task {title} could not be read"))
    }
}
fn allocate_id(used:&std::collections::HashSet<String>)->Result<String>{
    const ALPHABET:&[u8]=b"abcdefghijkmnpqrstuvwxyz23456789";
    (0..32).map(|_|{let raw=Uuid::new_v4().into_bytes();(0..4).map(|i|ALPHABET[(raw[i] as usize)%ALPHABET.len()] as char).collect::<String>()}).find(|id|!used.contains(id)).context("Could not allocate a board ID")
}
fn priority_marker(priority:&str)->Result<&'static str>{match priority{"urgent"=>Ok("🔺"),"high"=>Ok("⏫"),"medium"=>Ok("🔼"),"low"=>Ok("🔽"),_=>anyhow::bail!("Invalid task priority")}}
fn parse_groups(source:&str)->Vec<Group>{
    let Some((_,register))=source.split_once("\n# 🗂") else{return Vec::new()};
    register.lines().filter_map(|line|{
        let (name,id)=line.strip_prefix("- ")?.rsplit_once(" 🗂 ")?;
        let id=id.trim();if id.len()!=4||!id.chars().all(|c|c.is_ascii_alphanumeric()){return None}
        Some(Group{id:id.into(),name:name.trim().into()})
    }).collect()
}
fn ensure_unique_groups(groups:&[Group],tasks:&[Task])->Result<()> {
    let mut ids:std::collections::HashSet<&str>=tasks.iter().map(|task|task.id.as_str()).collect();
    for group in groups {anyhow::ensure!(ids.insert(&group.id),"Duplicate board ID #{} in the group register",group.id)}
    Ok(())
}
fn ensure_unique_ids(tasks:&[Task])->Result<()> {
    let mut seen=std::collections::HashSet::new();
    for task in tasks {anyhow::ensure!(seen.insert(&task.id),"Duplicate task ID #{} in the Markdown board; inspect Backlog.md and Backlog.completed.md before changing tasks",task.id)}
    Ok(())
}
fn task_id_locations(source:&str)->Vec<(String,usize)>{
    let mut found:Vec<(String,usize)>=Vec::new();let mut start:Option<usize>=None;let mut id:Option<String>=None;
    for (index,line) in source.lines().enumerate(){
        if line.starts_with("# 🗂"){break}
        if line.starts_with("- [")&&line.len()>=6&&line.as_bytes()[4]==b']'{
            if let (Some(start),Some(id))=(start.take(),id.take()){if valid_id(&id){found.push((id,start))}}
            start=Some(index+1);id=extract_id(line);
        }else if start.is_some()&&id.is_none(){id=extract_id(line)}
    }
    if let (Some(start),Some(id))=(start,id){if valid_id(&id){found.push((id,start))}}
    found
}
fn ensure_unique_ids_with_locations(active:&str,active_path:&PathBuf,archive:&str,archive_path:&PathBuf)->Result<()>{
    let mut seen=std::collections::HashMap::new();
    for (source,path) in [(active,active_path),(archive,archive_path)]{
        for (id,line) in task_id_locations(source){
            let here=format!("{}:{line}",path.display());
            if let Some(previous)=seen.insert(id.clone(),here.clone()){
                anyhow::bail!("Duplicate task ID #{id} at {previous} and {here}; repair the Markdown before changing tasks")
            }
        }
    }
    Ok(())
}
fn extract_id(line:&str)->Option<String>{line.split('🔗').nth(1)?.split_whitespace().next().map(str::to_owned)}
fn valid_id(id:&str)->bool{id.len()==4&&id.chars().all(|character|character.is_ascii_alphanumeric())}
fn task_id_warnings(source:&str,file:&str)->Vec<String>{
    let mut warnings=Vec::new();let mut in_tasks=false;
    let mut pending:Option<(usize,String,Option<String>)>=None;
    let finish=|pending:Option<(usize,String,Option<String>)>,warnings:&mut Vec<String>|{
        if let Some((line,title,id))=pending{if !id.as_deref().is_some_and(valid_id){warnings.push(format!("{file}:{line}: task {title:?} has no valid four-character ID; add or repair its 🔗 field in Markdown"))}}
    };
    for (index,line) in source.lines().enumerate(){
        if line.starts_with("# 🗂"){break}
        if SECTIONS.iter().any(|(_,heading)|line.trim()==*heading){finish(pending.take(),&mut warnings);in_tasks=true;continue}
        if !in_tasks{continue}
        if line.starts_with("- [")&&line.len()>=6&&line.as_bytes()[4]==b']'{
            finish(pending.take(),&mut warnings);
            pending=Some((index+1,title_without_fields(&line[6..]),extract_id(line)));
        }else if let Some((_,_,id))=pending.as_mut(){if id.is_none(){*id=extract_id(line)}}
    }
    finish(pending,&mut warnings);warnings
}
fn extract_group(line:&str)->Option<String>{line.split('🗂').nth(1)?.split_whitespace().next().map(str::to_owned)}
fn extract_priority(line:&str)->Option<String>{[("🔺","urgent"),("⏫","high"),("🔼","medium"),("🔽","low")].into_iter().find(|(marker,_)|line.contains(marker)).map(|(_,name)|name.into())}
fn title_without_fields(line:&str)->String{
    let start=[" 🗂 "," 🧱 "," 🔀 "," 👤 "," 🔺"," ⏫"," 🔼"," 🔽"," ➕ "," 🛫 "," ⏳ "," 📅 "," ✅ "," ❌ "," 🔗 "].iter().filter_map(|marker|line.find(marker)).min().unwrap_or(line.len());
    line[..start].trim_end().into()
}
fn rewrite_fields(block:&str,id:&str,group:&str,priority:Option<&str>)->Result<String>{
    let mut lines:Vec<String>=block.split_inclusive('\n').map(str::to_owned).collect();
    let line=lines.iter_mut().find(|line|extract_id(line).as_deref()==Some(id)).context("Task metadata line missing")?;
    let newline=if line.ends_with('\n'){"\n"}else{""};
    let mut field=line.trim_end_matches('\n').to_owned();
    for marker in ["🔺","⏫","🔼","🔽"] {field=field.replace(&format!(" {marker}"),"")}
    if let Some(start)=field.find("🗂 ") {
        let value_start=start+"🗂 ".len();let value_end=field[value_start..].find(char::is_whitespace).map(|offset|value_start+offset).unwrap_or(field.len());
        field.replace_range(value_start..value_end,group);
    }else if field.starts_with("- [") {
        let at=title_without_fields(&field[6..]).len()+6;
        field.insert_str(at,&format!(" 🗂 {group}"));
    }else {field.insert_str(2,&format!("🗂 {group} "))}
    if let Some(marker)=priority {
        let start=field.find("🗂 ").context("Task group field missing")?+"🗂 ".len();
        let end=field[start..].find(char::is_whitespace).map(|offset|start+offset).unwrap_or(field.len());
        field.insert_str(end,&format!(" {marker}"));
    }
    *line=format!("{field}{newline}");Ok(lines.concat())
}
fn parse(source:&str)->Vec<Task>{
    let mut section="planned";let mut tasks:Vec<Task>=Vec::new();
    for line in source.lines(){
        if line.starts_with("# 🗂"){break}
        if let Some((key,_))=SECTIONS.iter().find(|(_,heading)|line.trim()==*heading){section=key}
        else if line.starts_with("- [")&&line.len()>=6&&line.as_bytes()[4]==b']'{
            let state=match &line[3..4]{"x"|"X"=>"completed","/"=>"in_progress","-"=>"cancelled",_=>section};
            tasks.push(Task{id:extract_id(line).unwrap_or_default(),title:title_without_fields(&line[6..]),state:state.into(),notes:String::new(),group:extract_group(line),priority:extract_priority(line)});
        }else if let Some(task)=tasks.last_mut(){
            if task.id.is_empty(){if let Some(id)=extract_id(line){task.id=id;task.group=extract_group(line);task.priority=extract_priority(line);continue}}
            task.notes.push_str(line);task.notes.push('\n');
        }
    }
    tasks.into_iter().filter(|t|valid_id(&t.id)).collect()
}
fn extract_block(source:&str,id:&str)->Result<(String,String,String)>{
    let mut lines:Vec<String>=source.split_inclusive('\n').map(str::to_owned).collect();
    let mut start=None;let mut end=lines.len();
    for i in 0..lines.len(){
        if lines[i].starts_with("- ["){
            if let Some(previous)=start{end=i;start=Some(previous);break}
            let next=lines.get(i+1).map(String::as_str).unwrap_or("");
            if extract_id(&lines[i]).as_deref()==Some(id)||extract_id(next).as_deref()==Some(id){start=Some(i)}
        }else if start.is_some()&&(lines[i].starts_with("## ")||lines[i].starts_with("# 🗂")){end=i;break}
    }
    let start=start.context("Task not found")?;
    while end>start+2&&lines[end-1].trim().is_empty(){end-=1}
    let block=lines.drain(start..end).collect::<String>();
    let title=block.lines().next().and_then(|line|line.get(6..)).context("Malformed task")?.to_owned();
    Ok((lines.concat(),block,title))
}
fn insert_at_section(source:&mut String,state:&str,block:&str)->Result<()> {
    let heading=SECTIONS.iter().find(|(key,_)|*key==state).map(|(_,h)|*h).context("Unknown task section")?;
    let index=source.find(heading).context("Board is missing a required section")?+heading.len();
    let after=&source[index..];let offset=after.find('\n').map(|n|n+1).unwrap_or(0);
    source.insert_str(index+offset,&format!("\n{block}"));Ok(())
}
fn save_if_unchanged(path:&PathBuf,previous:&str,next:&str)->Result<()> {
    anyhow::ensure!(fs::read_to_string(path)?==previous,"Backlog changed on disk; refresh and try again");
    private_write(path,next.as_bytes())
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn new_card_details_are_markdown_backed(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let notes="Explain the handoff.\n- [ ] Keep this checklist in the task.";
        let task=boards.add_with_details(&store,&world.id,"Prepare walkthrough",notes,Some("hqrt"),Some("high")).unwrap();
        let board=boards.board(&store,&world.id).unwrap();let saved=board.tasks.iter().find(|entry|entry.id==task.id).unwrap();
        assert_eq!(saved.title,"Prepare walkthrough");assert_eq!(saved.priority.as_deref(),Some("high"));
        assert!(saved.notes.contains("Explain the handoff."));assert!(saved.notes.contains("- [ ] Keep this checklist in the task."));
        assert_eq!(board.tasks.len(),1);
        assert!(fs::read_to_string(board.path).unwrap().contains("  - [ ] Keep this checklist in the task."));
    }
    #[test]fn appended_context_keeps_existing_evidence_and_archived_card(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let task=boards.add_with_details(&store,&world.id,"Review launch","Source: [Worklog intake #1](../../assistant/intakes/example/source.md)",Some("hqrt"),None).unwrap();
        let updated=boards.append_note(&store,&world.id,&task.id,"Make the acceptance criteria clear.\n- [ ] Keep the source link.").unwrap();
        assert!(updated.notes.contains("Source: [Worklog intake #1]"));assert!(updated.notes.contains("Owner context"));
        assert!(updated.notes.contains("- [ ] Keep the source link."));assert_eq!(boards.board(&store,&world.id).unwrap().tasks.len(),1);
        boards.move_task(&store,&world.id,&task.id,"completed").unwrap();
        let archived=boards.append_note(&store,&world.id,&task.id,"Checked after review.").unwrap();
        assert_eq!(archived.state,"completed");assert!(archived.notes.contains("Checked after review."));
        assert!(archived.notes.contains("Source: [Worklog intake #1]"));
    }
    #[test]fn groups_and_priorities_follow_markdown_without_duplicate_tasks(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let group=boards.add_group(&store,&world.id,"Client launch").unwrap();
        assert_eq!(boards.add_group(&store,&world.id,"client launch").unwrap().id,group.id);
        let task=boards.add_with_details(&store,&world.id,"Check release","",Some(&group.id),Some("high")).unwrap();
        assert_eq!(task.group.as_deref(),Some(group.id.as_str()));assert_eq!(task.priority.as_deref(),Some("high"));
        assert!(boards.add_with_details(&store,&world.id,"Unknown","",Some("xxxx"),None).is_err());
        assert!(boards.add_with_details(&store,&world.id,"Unknown","",None,Some("critical")).is_err());
        boards.move_task(&store,&world.id,&task.id,"in_progress").unwrap();
        boards.move_task(&store,&world.id,&task.id,"completed").unwrap();
        let board=boards.board(&store,&world.id).unwrap();
        assert_eq!(board.groups.iter().filter(|entry|entry.id==group.id).count(),1);
        let saved=board.tasks.iter().find(|entry|entry.id==task.id).unwrap();
        assert_eq!(saved.group.as_deref(),Some(group.id.as_str()));assert_eq!(saved.priority.as_deref(),Some("high"));
        let archive=fs::read_to_string(board.archive_path).unwrap();assert!(archive.contains(&format!("🗂 {} ⏫",group.id)));
        let changed=boards.set_metadata(&store,&world.id,&task.id,"hqrt",Some("urgent")).unwrap();
        assert_eq!(changed.group.as_deref(),Some("hqrt"));assert_eq!(changed.priority.as_deref(),Some("urgent"));
        assert!(boards.set_metadata(&store,&world.id,&task.id,"missing",None).is_err());
        assert_eq!(boards.board(&store,&world.id).unwrap().tasks.iter().filter(|entry|entry.id==task.id).count(),1);
    }
    #[test]fn one_line_metadata_keeps_title_and_moves_by_stable_id(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let path=Boards::path(&store,&world.id).unwrap();let source=Boards::read(&path,&Boards::template(&store,&world.id).unwrap()).unwrap();
        let source=source.replace("## Planned\n","## Planned\n\n- [ ] Inspect contract 🗂 hqrt 🔺 ➕ 2026-09-27 🔗 abcd\n");fs::write(&path,source).unwrap();
        let task=boards.board(&store,&world.id).unwrap().tasks.remove(0);
        assert_eq!(task.title,"Inspect contract");assert_eq!(task.group.as_deref(),Some("hqrt"));assert_eq!(task.priority.as_deref(),Some("urgent"));
        let moved=boards.move_task(&store,&world.id,"abcd","in_progress").unwrap();assert_eq!(moved.title,"Inspect contract");
        let updated=boards.set_metadata(&store,&world.id,"abcd","hqrt",Some("low")).unwrap();
        assert_eq!(updated.priority.as_deref(),Some("low"));assert_eq!(updated.title,"Inspect contract");
        assert!(fs::read_to_string(path).unwrap().contains("Inspect contract 🗂 hqrt 🔽 ➕"));
    }
    #[test]fn title_edit_preserves_fields_notes_and_archived_card(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let task=boards.add_with_details(&store,&world.id,"Original title","",None,Some("high")).unwrap();
        let path=Boards::path(&store,&world.id).unwrap();let text=fs::read_to_string(&path).unwrap();
        fs::write(&path,text.replace(&format!("🔗 {}\n",task.id),&format!("🔗 {}\n  Keep this evidence.\n",task.id))).unwrap();
        assert!(boards.set_title(&store,&world.id,&task.id,"Stale title","Wrong").is_err());
        let changed=boards.set_title(&store,&world.id,&task.id,"Original title","Better title").unwrap();
        assert_eq!(changed.title,"Better title");assert_eq!(changed.priority.as_deref(),Some("high"));assert!(changed.notes.contains("Keep this evidence."));
        boards.move_task(&store,&world.id,&task.id,"completed").unwrap();
        let archived=boards.set_title(&store,&world.id,&task.id,"Better title","Final title").unwrap();
        assert_eq!(archived.title,"Final title");assert_eq!(archived.state,"completed");assert_eq!(archived.id,task.id);
        assert!(boards.board(&store,&world.id).unwrap().tasks.iter().filter(|entry|entry.id==task.id).count()==1);
    }
    #[test]fn move_keeps_notes_and_archives_without_loss(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let one=boards.add(&store,&world.id,"First task").unwrap();let two=boards.add(&store,&world.id,"Second task").unwrap();
        assert_eq!(one.id.len(),4);
        let path=Boards::path(&store,&world.id).unwrap();let source=fs::read_to_string(&path).unwrap();
        fs::write(&path,source.replace(&format!("🔗 {}\n",one.id),&format!("🔗 {}\n\n  Detailed notes stay here.\n",one.id))).unwrap();
        boards.move_task(&store,&world.id,&one.id,"in_progress").unwrap();
        boards.move_task(&store,&world.id,&one.id,"completed").unwrap();
        let board=boards.board(&store,&world.id).unwrap();
        assert_eq!(board.tasks.len(),2);assert!(board.tasks.iter().any(|t|t.id==one.id&&t.state=="completed"&&t.notes.contains("Detailed notes")));
        assert!(board.tasks.iter().any(|t|t.id==two.id&&t.state=="planned"));
        assert!(fs::read_to_string(board.archive_path).unwrap().contains(&format!("🔗 {}",one.id)));
    }
    #[test]fn source_key_makes_intake_add_retry_safe(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let source="Source: [Worklog intake #1](../../assistant/intakes/11111111-1111-4111-8111-111111111111/source.md)";
        let body=format!("{source}\n\nCheck the recording and follow up.");
        let first=boards.add_with_notes(&store,&world.id,"Follow up",&body,Some(source)).unwrap();
        let repeated=boards.add_with_notes(&store,&world.id,"Follow up",&body,Some(source)).unwrap();
        assert_eq!(first.id,repeated.id);
        let parsed=boards.board(&store,&world.id).unwrap();
        assert_eq!(parsed.tasks.len(),1);
        assert!(parsed.tasks[0].notes.contains("Check the recording"));
    }
    #[test]fn linking_existing_completed_task_keeps_one_source(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let task=boards.add(&store,&world.id,"Review the board").unwrap();boards.move_task(&store,&world.id,&task.id,"completed").unwrap();
        let source="Source: [Worklog intake](../../assistant/intakes/11111111-1111-4111-8111-111111111111/source.md) · Draft: 22222222-2222-4222-8222-222222222222";
        boards.link_source(&store,&world.id,&task.id,source,"#1").unwrap();
        boards.link_source(&store,&world.id,&task.id,source,"#1").unwrap();
        let board=boards.board(&store,&world.id).unwrap();assert_eq!(board.tasks.len(),1);
        assert_eq!(board.tasks[0].notes.matches(source).count(),1);assert_eq!(board.tasks[0].state,"completed");
    }
    #[test]fn duplicate_task_ids_fail_without_changing_either_file(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let task=boards.add(&store,&world.id,"Review evidence").unwrap();
        let active=Boards::path(&store,&world.id).unwrap();let archive=Boards::archive_path(&store,&world.id).unwrap();
        let original=fs::read_to_string(&active).unwrap();
        let duplicate=format!("# Completed work\n\n## Completed\n\n- [x] Review evidence\n  🗂 hqrt 🔗 {}\n",task.id);
        fs::write(&archive,&duplicate).unwrap();
        let error=boards.board(&store,&world.id).err().unwrap().to_string();assert!(error.contains("Duplicate task ID"));assert!(error.contains("Backlog.md:"));assert!(error.contains("Backlog.completed.md:"));
        let paths=Boards::paths(&store,&world.id).unwrap();assert_eq!(paths.active,active.to_string_lossy());assert_eq!(paths.archive,archive.to_string_lossy());
        assert!(boards.move_task(&store,&world.id,&task.id,"completed").is_err());
        assert!(boards.add(&store,&world.id,"Another task").is_err());
        assert_eq!(fs::read_to_string(active).unwrap(),original);
        assert_eq!(fs::read_to_string(archive).unwrap(),duplicate);
    }
    #[test]fn externally_broken_task_id_is_visible_as_a_warning(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let valid=boards.add(&store,&world.id,"Keep visible").unwrap();
        let path=Boards::path(&store,&world.id).unwrap();let text=fs::read_to_string(&path).unwrap();
        let broken=text.replace("## Planned\n","## Planned\n\n- [ ] Repair this external card\n  🗂 hqrt 🔗 ?bad\n");
        fs::write(&path,&broken).unwrap();
        let board=boards.board(&store,&world.id).unwrap();
        assert_eq!(board.tasks.len(),1);assert_eq!(board.tasks[0].id,valid.id);
        assert_eq!(board.warnings.len(),1);assert!(board.warnings[0].contains("Repair this external card"));
        assert_eq!(fs::read_to_string(path).unwrap(),broken);
    }
    #[test]fn expected_state_prevents_reopening_a_card(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        let task=boards.add(&store,&world.id,"Review evidence").unwrap();boards.move_task(&store,&world.id,&task.id,"completed").unwrap();
        assert!(boards.move_task_if_state(&store,&world.id,&task.id,"planned","in_progress").is_err());
        assert_eq!(boards.board(&store,&world.id).unwrap().tasks[0].state,"completed");
    }
    #[test]fn cancelled_external_card_is_not_reported_as_completed(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Test","lab").unwrap();let boards=Boards::new();
        boards.board(&store,&world.id).unwrap();
        let archive=Boards::archive_path(&store,&world.id).unwrap();
        fs::write(&archive,"# Completed work\n\n## Completed\n\n- [-] Dropped integration\n  🗂 hqrt ➕ 2026-09-27 ❌ 2026-09-27 🔗 a1b2\n").unwrap();
        let board=boards.board(&store,&world.id).unwrap();
        assert_eq!(board.tasks.len(),1);assert_eq!(board.tasks[0].state,"cancelled");
        assert!(board.warnings.is_empty());
    }
}
