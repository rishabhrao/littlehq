import type {AppearanceStyle,Attention,Pane,Snapshot,World} from './api';

export type Presentation={path:string;text:string|null;imageUrl:string|null};
export type BoardPreviewTask={id:string;title:string;state:string;group:string|null};
export type BoardGroup={id:string;name:string};
export type ActiveTaskLink={id:string;title:string;pane:string;assigned_at:number};

export type OfficeProps={
 world:World;
 snapshot:Snapshot;
 stale?:boolean;
 lastObserved?:number|null;
 archivedCount?:number;
 attention:Attention[];
 history:Attention[];
 boardCounts:{planned:number;active:number;warnings:number}|null;
 boardTasks:BoardPreviewTask[];
 boardGroups:BoardGroup[];
 taskLinks:ActiveTaskLink[];
 assistantConnected:boolean;
 appearance:AppearanceStyle;
 previewActive:boolean;
 presentation:Presentation|null;
 onEnter:(pane:Pane)=>void;
 onGlance:(pane:Pane)=>void;
 onWorkspace:(id:string)=>void;
 onAttention:(item:Attention)=>void;
 onDashboard:()=>void;
 onBoard:()=>void;
 onTopic:(id:string)=>void;
 onTask:(id:string)=>void;
 onArchive:()=>void;
 onAssistant:()=>void;
 onOverview:()=>void;
 onJump:()=>void;
 onStyle?:()=>void;
 onWorklog?:()=>void;
 onTeamUpdate?:(workspace:string,pane:Pane)=>void;
};
