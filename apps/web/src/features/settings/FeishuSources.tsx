import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, MessageCircle, Users, X } from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { paths } from "../../app/navigation/paths";
import { defaultGroupTrigger, personalSources, type GroupTrigger, type SourceAction, type SourceState } from "../../core/ipc/feishuPersonal";
import { hasDailyBudget } from "../../core/ipc/coordinator";
import { FeishuWindowSettings } from "./FeishuWindowSettings";
import { useFeishuPolling } from "./FeishuPolling";
import { Select } from "../../components/Select";
import { feishuSelection } from "../../core/preview/feishuSelection";
import { backgroundProjects, maxBackgroundProjects } from "../../core/preview/backgroundProjects";
import { binding, type Binding } from "../../core/ipc/desk";
import { modelEndpoint } from "../../core/localModel";
import "./feishuSources.css";

type Props = { account:string; authorizeGroups:()=>void };

export function OwnMessages({checked, disabled, onChange}: {
  checked: boolean; disabled: boolean; onChange?: (checked: boolean) => void;
}) {
  const { say } = useDesk();
  return <label className="profile-choice">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={e=>onChange?.(e.target.checked)}/>
    {say("Include my own messages","允许本人消息触发")}
  </label>;
}

export function FeishuSources({account, authorizeGroups}:Props) {
  const { say, projects, local:{modes, connections, choices: modelChoices} } = useDesk();
  const { seconds } = useFeishuPolling();
  const [data, show] = useState<SourceState>();
  const followedId = useId();
  const [expanded, setExpanded] = useState(true);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState(false);
  const [newTrigger, setNewTrigger] = useState<GroupTrigger>(defaultGroupTrigger);
  const [name, setName] = useState("");
  const [searched, setSearched] = useState(false);
  const [me, setMe] = useState(account);
  const [includeSelf, setIncludeSelf] = useState(false);
  const [target, setTarget] = useState<string[]>([]);
  const [editing, edit] = useState<{index: number | "new"; ids: string[] | null}>();
  const locked = busy || !!editing;
  const seq = useRef(0);
  const running = !!data?.running;
  const mode = modes.state;
  const model = mode?.background;
  const available = projects.filter(p => p.revision);
  const authorized = mode && !modes.failed ? backgroundProjects(mode, available) : [];
  const connection = connections.find(c => c.provider === model?.provider && modelEndpoint(c.endpoint) === model.endpoint);
  const directory = modelChoices.directory(connection?.session);
  const catalog = directory.status === "idle" && !directory.expired ? directory.catalog : undefined;
  const canEnable = mode?.status === "off" && model && connection && catalog &&
    catalog.models.some(m => m.model === model.model && (!model.effort || m.efforts.includes(model.effort))) &&
    authorized.length > 0 && hasDailyBudget(mode);
  const label = (id:string) => {
    const project = available.find(p=>p.id===id);
    if (!project) return say("Project missing", "项目已失效");
    return project.name + (available.some(p=>p.name===project.name && p.id!==id) ? " · "+id.slice(0,6) : "");
  };
  const all = authorized.length ? say("Authorized projects", "已授权项目") :
    say("Choose projects", "请选择项目");
  const selection = (ids: string[]) => ids.length ? ids.map(label).join("、") : all;

  async function enableBackground() {
    if (!canEnable || !model || !connection || !catalog || !mode) return;
    const scope = available.map(binding).filter((p): p is Binding => !!p && authorized.includes(p.project_id));
    setBusy(true);
    fail("");
    try {
      await modes.request({
        op: "background", profile: connection.usesProfile ? connection.model : undefined, revision: mode.background_revision, session: connection.session,
        catalog: catalog.revision, model: model.model, effort: model.effort ?? undefined,
        max_tokens: model.max_tokens, projects: scope, budget: mode.budget,
      });
    } catch {
      fail(say("Check the background model and project selection.", "请核对常驻模型和项目选择。"));
      modes.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function request(action:SourceAction) {
    const id = ++seq.current;
    if(action.op!=="progress") setBusy(true);
    try {
      const next = await personalSources(action);
      if(id!==seq.current) return;
      show(next);
      if (action.op === "add" || action.op === "follow_self") setExpanded(true);
      if (next.running || action.op === "stop") modes.clearRestoreIssue();
      if (next.running || action.op === "stop") setIncludeSelf(false);
      edit(undefined);
      fail("");
      if(action.op==="search") setSearched(true);
      if(action.op==="search") setNewTrigger(defaultGroupTrigger);
      if(action.op==="add"||action.op==="follow_self"||action.op==="bind"||action.op==="remove"||action.op==="start"||action.op==="trigger"||action.op==="follow_thread"){
        setName(""); setTarget([]); setSearched(false);
      }
    } catch(err) {
      if(id!==seq.current) return;
      fail(err==="model" ? say("Check the background model, project grants and daily limit.","请核对常驻模型、项目授权和当日额度。")
        : err==="self_chat" ? say("Could not find your self-chat. Send yourself a text in Feishu, check access and retry.","未找到自聊，请在飞书给自己发一条文字，核对权限后重试。")
        : err==="permission" ? say("Group access needs authorization.","请先授权群聊访问。")
        : err==="expired" ? say("Selection changed. Refresh before continuing.","选择已变化，请刷新后重试。")
        : err==="storage" ? say("Cannot read or save the local selection.","无法读取或保存本机设置。")
        : err==="login" ? say("Sign in again to manage sources.","请重新登录后管理关注范围。")
        : say("Could not complete the request. Check access and try again.","操作失败，请检查飞书权限和网络后重试。"));
    } finally {
      if(id===seq.current && action.op!=="progress") setBusy(false);
    }
  }

  useEffect(modes.refresh,[modes.refresh]);
  useEffect(()=>{
    if (modes.restoring) return;
    const timer=window.setTimeout(()=>void request({op:"list"}),0);
    return ()=>{window.clearTimeout(timer);seq.current++;};
  },[modes.restoring]);
  useEffect(()=>{
    if(!running || busy) return;
    const timer=window.setInterval(()=>void request({op:"progress"}),5000);
    return ()=>window.clearInterval(timer);
  },[running,busy]);

  const ownEnabled = data?.running ? data.include_self : includeSelf;
  const active = data?.sources.filter((_, i)=>i!==data.self_index || ownEnabled) ?? [];
  const invalid = active.some(s=>s.project_ids.some(id=>!authorized.includes(id)));
  const missingAccess = data && !data.groups && data.sources.some(s=>s.group);
  const needGroups = missingAccess || (group && !data?.groups);
  const ready = !!mode && mode.status==="ready" && !!model && !invalid && !!mode.projects.length &&
    authorized.length === mode.projects.length &&
    !modes.failed && !missingAccess;
  const auto = active.some(s=>!s.project_ids.length);
  const infer = active.some(s=>s.project_ids.length !== 1);
  const alert = error && <div role="alert">{error} <button className="subtle" disabled={busy}
    onClick={()=>{setSearched(false); void request({op:"list"}); modes.refresh();}}>{say("Refresh","刷新")}</button></div>;
  const ownSwitch = <OwnMessages checked={ownEnabled} disabled={!data || running || locked} onChange={setIncludeSelf}/>;
  if (!data) return <>{ownSwitch}{alert || <p>{say("Loading chats…","正在读取关注范围…")}</p>}</>;
  const {version,analysis} = data;
  const triggers: {value: GroupTrigger; label: string}[] = [
    {value: "mention", label: say("@ me only", "仅 @ 我")},
    {value: defaultGroupTrigger, label: say("@ me or name", "@ 我或点名")},
    {value: "smart", label: say("Smart", "智能判断")},
  ];
  function triggerPicker(value: GroupTrigger, label: string, index?: number) {
    if (running) return <small>{triggers.find(t=>t.value===value)?.label}</small>;
    return <Select size="compact" ariaLabel={label} value={value} options={triggers} disabled={locked}
      onChange={choice=>{
        const trigger = triggers.find(t=>t.value===choice)?.value;
        if (!trigger || trigger === value) return;
        if (index === undefined) setNewTrigger(trigger);
        else void request({op:"trigger", version, index, trigger});
      }}/>;
  }
  function picker(index: number | "new", ids: string[], name: string) {
    const active = editing?.index === index;
    const title = active && editing.ids?.length === 0
      ? say("Choose projects", "请选择项目")
      : selection(active ? editing.ids ?? [] : ids);
    return <button className="secondary source-binding" aria-label={name}
      disabled={busy || (!!editing && !active)} aria-expanded={active}
      onClick={()=>edit(editing ? undefined : { index, ids: ids.length ? ids : null })}>
      <span>{title}</span><ChevronDown size={14}/>
    </button>;
  }
  function choices(index: number | "new") {
    if (!editing || editing.index !== index) return null;
    const { checked: ids, projectIds } = feishuSelection(editing.ids, authorized);
    const options = [...new Set([...available.map(p=>p.id), ...ids])];
    return <div className="source-choices" role="group" aria-label={say("Project selection","选择项目")}>
      <div className="source-options">
        {options.map(id=>{
          const checked = ids.includes(id);
          const granted = authorized.includes(id);
          return <label className="profile-choice" key={id}>
            <input type="checkbox" checked={checked} disabled={busy || (!checked && !granted)}
              onChange={()=>edit({index,ids:checked ? ids.filter(k=>k!==id) : [...ids,id]})}/>
            {label(id)}{!granted && <small>{say("Not authorized","未授权")}</small>}
          </label>;
        })}
      </div>
      <p aria-live="polite">{editing.ids === null
        ? authorized.length ? say("The model chooses among authorized projects.", "由模型在已授权项目中判断。")
          : !available.length ? say("Create a project first.", "请先创建项目。")
          : available.length > maxBackgroundProjects ? say("Choose up to 12 projects in background settings.", "请在常驻设置中选择最多 12 个项目。")
          : say("Review your project selection in background settings.", "请在常驻设置中核对项目选择。")
        : !ids.length ? say("Select a project or restore the default.", "请至少选择一个项目，或恢复默认。")
        : ids.length===1 ? say("Always use the selected project.", "直接归入所选项目。")
        : say("The model can choose only from these "+ids.length+" projects.", "模型仅在所选 "+ids.length+" 个项目中判断。")}
        {available.length > authorized.length && <> <Link to={paths.models+"#background"}>{say("Background settings","常驻设置")}</Link></>}</p>
      <div className="source-actions">
        <button className="subtle" disabled={busy || editing.ids === null} onClick={()=>edit({index,ids:null})}>{say("Restore default","恢复默认")}</button>
        <button className="secondary" disabled={busy} onClick={()=>edit(undefined)}>{say("Cancel","取消")}</button>
        <button className="primary" disabled={busy || !projectIds || !ids.length || ids.some(id=>!authorized.includes(id))} onClick={()=>{
          if (!projectIds) return;
          if (index==="new") { setTarget(projectIds); edit(undefined); }
          else void request({op:"bind",index,version,project_ids:projectIds});
        }}>{say("Apply","应用")}</button>
      </div>
    </div>;
  }
  return <div className="feishu-sources">
    <div className="row">
      {ownSwitch}
      {!running && data.self_index == null && data.sources.length < 12 &&
        <button className="secondary" disabled={locked} onClick={()=>void request({op:"follow_self",version})}>
          {say("Follow myself","关注自己")}</button>}
    </div>
    {ownEnabled ? <p>{say("Your own messages in followed chats are redacted and sent to the background model. This selection also applies when reception resumes.",
      "已关注聊天中的本人消息会脱敏后发给常驻模型。重启恢复接收时沿用此选择。")}</p>
      : data.self_index != null && <p>{say("Enable your own messages to receive texts sent to yourself.", "勾选「允许本人消息触发」后才能接收自聊消息。")}</p>}
    <FeishuWindowSettings value={data.windows} running={running} disabled={locked}
      onChange={windows => void request({op:"windows", version, windows})} />
    <div className="row">
      <button
        type="button"
        className="followed-toggle"
        aria-expanded={expanded}
        aria-controls={followedId}
        onClick={() => setExpanded(open => !open)}
      >
        <ChevronDown size={15} aria-hidden="true" />
        <b>{say("Followed chats","关注的聊天")} · {data.sources.length}</b>
      </button>
      {running && <span className="badge" data-active="true">{say("Receiving","接收中")}</span>}
    </div>
    <div className="followed-chats" id={followedId} hidden={!expanded}>
      <p>{say("Projects are selected by default. Select one to fix the destination or several to limit the model’s choices. Unclear matches stay unassigned.",
        "默认全选，交由模型判断归属。手动选择一个项目可固定归属，多选可限定范围。归属不明时待核对。")}</p>
      {data.sources.map((row,i)=>{
        const Icon = row.group ? Users : MessageCircle;
        return <div key={i} className="source-line">
          <span><Icon size={15} aria-label={row.group?say("Group","群聊"):say("Direct","私聊")} />{row.label}{i===data.self_index && say(" (myself)","（自己）")}{row.drive && say(" · Auto on"," · 已开启驱动")}</span>
          {row.group && triggerPicker(row.trigger, say("Trigger for ","触发策略 · ")+row.label, i)}
          {running ? <b>{selection(row.project_ids)}</b> :
            picker(i,row.project_ids,say("Projects for ","绑定项目 · ")+row.label)}
          {!running && <button className="subtle" disabled={locked} aria-label={say("Remove ","取消关注 · ")+row.label}
            onClick={()=>void request({op:"remove",index:i,version})}><X size={15}/></button>}
          {row.group && <label className="follow-thread">
            <input type="checkbox" checked={row.follow_thread} disabled={locked || running}
              aria-label={say("Follow replies in ","跟进同一回复链 · ")+row.label}
              onChange={event=>void request({op:"follow_thread",version,index:i,enabled:event.currentTarget.checked})}/>
            {say("Follow replies in the same thread","跟进同一回复链")}
          </label>}
          {choices(i)}
        </div>;
      })}
    </div>
    {((expanded && data.sources.some(row=>row.group)) || (group && searched && data.found.length>0)) &&
      <p>{say("By default, new requests must mention you or name you. Smart sends all eligible group texts to the model after redaction. Following a thread also sends redacted replies from other participants during follow-up, even without a mention. These extra replies can only supplement that workflow.",
        "默认只分析 @ 你或点名的消息。智能判断会将符合接收条件的群消息脱敏后交给模型。开启「跟进同一回复链」后，跟进期内其他成员没有点名的同链回复也会脱敏后交给模型，仅用于补充原工作流。")}</p>}
    {!running && data.sources.length<12 && <div className="source-add">
      <div className="source-types" role="group" aria-label={say("Chat type","会话类型")}>
        {[false,true].map(value=><button key={String(value)} className="subtle" aria-pressed={group===value}
          disabled={locked} onClick={()=>{setGroup(value);setName("");setSearched(false);setTarget([]);}}>
          {value?say("Group","群聊"):say("Direct","私聊")}
        </button>)}
      </div>
      {group && !data.groups ? <p>{say("Group search and message access require additional permission.","搜索和读取群聊需要额外授权。")}</p> :
        <form className="source-search" onSubmit={e=>{e.preventDefault();if(!locked && name.trim())void request({op:"search",name:name.trim(),group});}}>
          <input aria-label={group?say("Group name","群名称"):say("Colleague","同事姓名")} placeholder={group?say("Search joined groups","搜索已加入的群聊"):say("Search past contacts","搜索有过私聊的同事")}
            autoComplete="off" value={name} maxLength={50} disabled={locked} onChange={e=>{setName(e.target.value);setSearched(false);}}/>
          <button className="secondary" disabled={locked||!name.trim()}>{say("Search","搜索")}</button>
        </form>}
      {searched && (!data.found.length ? <p role="status">{say("No additional chats found.","没有找到可添加的聊天。")}</p> :
        <>
          {group && <div className="source-line"><span>{say("Group trigger","群聊触发策略")}</span>
            {triggerPicker(newTrigger, say("New group trigger","新增群聊的触发策略"))}</div>}
          <div className="source-line"><span>{say("Destination","归属项目")}</span>
            {picker("new",target,say("New chat destination","新增聊天的归属项目"))}
            {choices("new")}</div>
          {data.found.map((row,index)=><div className="source-line" key={index}>
            <span>{row.label}</span>
            <button className="secondary" disabled={locked} onClick={()=>void request({op:"add",version,index,project_ids:target,
              ...(row.group ? {trigger:newTrigger} : {})})}>
              {say("Follow","关注")}</button>
          </div>)}
        </>)}
    </div>}
    {!running && needGroups && <button className="secondary" disabled={locked} onClick={authorizeGroups}>{say("Authorize groups","授权群聊")}</button>}
    {alert}
    {data.sources.length > 0 && <p>
      <Link to={paths.messages}>{say("View messages and set workflow triggers", "查看消息与设置工作流驱动")}</Link>
      {" · "}{say("Off by default per chat. Revisions send the draft and summary to the background model and use its budget. ALDER never replies automatically.",
        "每个聊天默认关闭自动驱动。开启后，自动改稿会将草稿和摘要发给常驻模型，计入常驻预算。不会自动回复飞书。")}
    </p>}
    {modes.restoreIssue === "feishu" && !running && <p role="alert">
      {say("Could not restore reception. Check your Feishu account, permissions and followed chats.",
        "未能恢复接收，请核对飞书账号、权限和已关注聊天。")}
    </p>}
    {data.interrupted && <p role="alert">{say("Stopped after an interruption. Check access before starting again. Relaunch to retry from the last checkpoint.",
      "接收已中断。请核对账号、权限和模型后重新开启，重启后将尝试从上次检查点补拉。")}</p>}
    {running ? <>
      <p role="status">{say("Received","已接收")} {data.accepted} · {say("Filtered","已过滤")} {analysis?.quiet??0}
        {data.include_self && say(" · Includes my messages"," · 包含本人消息")}
        {seconds && " · " + say(`Every ${seconds} s`, `每 ${seconds} 秒检查`)}
        {data.checked && " · "+say("Last check ","上次检查 ")+new Date(data.checked).toLocaleTimeString()}
        {data.gaps>0 && " · "+say("Missed ","遗漏 ")+data.gaps}</p>
      <button className="secondary" disabled={busy} onClick={()=>void request({op:"stop"})}>
        {say("Stop receiving and edit","停止接收并编辑")}</button>
    </> : data.sources.length>0 && <div className="source-policy">
      {!ready && !missingAccess && <>
        <p>{invalid ? say("A bound project is missing or unauthorized. Update it before starting.","绑定项目已失效或未授权，请重新选择或授权。") :
          canEnable ? [model.model, model.endpoint, authorized.map(label).join("、")].join(" · ") :
          say("Check the connection and enable the background model.", "请检查连接并启用常驻模型。")} <Link to={paths.models+"#background"}>{say("Background settings","常驻设置")}</Link></p>
        {!invalid && canEnable && <button className="secondary" disabled={locked} onClick={()=>void enableBackground()}>
          {say("Enable background model","启用常驻模型")}</button>}
      </>}
      {ready && <>
        <label>{say("How colleagues address you (defaults to your Feishu name)","同事对你的称呼（默认使用飞书名）")}<input value={me} maxLength={64} disabled={busy} onChange={e=>setMe(e.target.value)}/></label>
        <p>{seconds && say(`Checks new text about every ${seconds} seconds. `, `约每 ${seconds} 秒检查新文字。`)}
          {say("Shares redacted text, your name, message time","将脱敏正文、称呼、消息时间")}
          {say(", redacted excerpts and workflow summaries from the same chat when auto-create is on", "、开启自动创建时同一聊天的脱敏片段和工作流摘要")}
          {infer && say(" and, when routing, only that chat’s candidate project names","，以及需要判断归属时该聊天的候选项目名")}
          {say(" with ","发给 ")}{model.model} · {model.endpoint}{say(". Model use is tracked daily. With a saved connection, relaunching resumes reception and catches up on missed text.", "。模型用量按日统计。使用已保存的连接时，重启会自动恢复接收并补拉离线消息。")}</p>
        <p>{say("Workflow summaries keep short redacted quotes locally after inbox messages expire.",
          "消息过期后，工作流摘要中的脱敏短引文仍保存在本机。")}</p>
        {auto && <p>{say("Default project scope","默认项目范围")} · {authorized.map(label).join("、")}</p>}
        <button className="primary accent-action" disabled={locked || !me.trim() || !active.length} onClick={()=>void request({
          op:"start", version, projects:mode.projects,revision:mode.background_revision,model:model.model,
          endpoint:model.endpoint,me:me.trim(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
          include_self:includeSelf
        })}>{say("Enable reception and analysis","开启接收与分析")}</button>
      </>}
    </div>}
  </div>;
}
