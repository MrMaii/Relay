"""Loss-limited, local conversion of visible conversation text. No prompt replay."""
from datetime import datetime, timezone
import json
import uuid

from library import parse_line, UUID


def stamp(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')


def timestamp(raw,fallback):
    try:
        date=datetime.fromisoformat(raw)
        if date.tzinfo:return stamp(date)
    except (ValueError,TypeError):pass
    return fallback


def hidden(part):
    return (part.get('isMeta') or part.get('isCompactSummary') or part.get('isSidechain')
            or part.get('isVisible') is False or part.get('isHidden')
            or part.get('phase') in ('analysis','reasoning'))


def claude_line(row):
    # In practice one user turn may combine a visible text block with
    # synthetic reminders or tool results. Filter the blocks separately.
    if hidden(row):return None
    message=row.get('message')
    if not isinstance(message,dict) or hidden(message) or message.get('role',row['type'])!=row['type']:return None
    value=message.get('content')
    if isinstance(value,str):value=[{'type':'text','text':value}]
    if not isinstance(value,list):return None
    keep=[]
    for block in value:
        if not isinstance(block,dict) or block.get('type') not in ('text','input_text','output_text'):continue
        if hidden(block):continue
        part=block.get('text')
        if not isinstance(part,str) or not part.strip():continue
        if part.lstrip().startswith(('<system-reminder>', '<local-command-', '<command-name>',
                                    '<task-notification>', '<command-message>', '<command-args>',
                                    '<local-command-caveat>', '<ide_opened_file>', '<ide_selection>')):continue
        keep.append(part)
    if keep:return row['type'],'\n'.join(keep)


def read(file,kind,sid,fallback):
    """One canonical stream, even when Codex stores both legacy and item events."""
    rows=[]
    parent=None
    old=None
    header=False
    with file.open('rb') as f:
        for line in f:
            if not line.strip():continue
            if not line.endswith(b'\n'):raise ValueError('会话尚未写完')
            row=json.loads(line)
            if not isinstance(row,dict):raise ValueError('会话格式异常')
            if kind=='codex':
                if not header or row.get('type')=='session_meta':
                    if row.get('type')!='session_meta' or (row.get('payload') or {}).get('id')!=sid:
                        raise ValueError('Codex 会话编号不符')
                    header=True
                    continue
                if row.get('type')!='event_msg':continue
                payload=row.get('payload',{})
                event=payload.get('type')
                if event=='thread_rolled_back':raise ValueError('有回退记录，请在原账号核对')
                item=payload.get('item') or {}
                if hidden(row) or hidden(payload) or hidden(item):continue
                if event=='item_completed':
                    # Item messages can be interleaved with annotations, non-text
                    # blocks and tool payloads. Do not stringify those as chat.
                    role={'AgentMessage':'assistant','UserMessage':'user'}.get(item.get('type'))
                    if not role:continue
                    blocks=item.get('content') or []
                    parts=[b['text'] for b in blocks if isinstance(b,dict) and not hidden(b)
                           and b.get('type') in (None,'text','input_text','output_text','Text')
                           and isinstance(b.get('text'),str) and b['text'].strip()]
                    parsed=(role,'\n'.join(parts) if parts else item.get('text') if not blocks else None)
                    if not parsed[1]:continue
                else:parsed=parse_line(row,kind)
                if not parsed:continue
                family=event=='item_completed'
                if old and old[0]!=family and old[1]==parsed:
                    old=None
                    continue
                old=family,parsed
            else:
                if row.get('type') not in ('user','assistant') or row.get('isSidechain'):continue
                if row.get('sessionId') not in (None,sid):
                    raise ValueError('Claude 会话编号不符')
                if UUID.fullmatch(str(row.get('uuid'))):parent=row['uuid']
                parsed=claude_line(row)
                if not parsed:continue
            role,text=parsed
            if not isinstance(text,str) or not text.strip():continue
            text=text.replace('\r\n','\n').strip()
            if not rows and role!='user':continue
            rows.append((role,text,timestamp(row.get('timestamp'),fallback)))
    if not rows:raise ValueError('没有可转换的用户文字，已跳过')
    return rows,parent


def difference(source,dest):
    before=[v[:2] for v in dest]
    after=[v[:2] for v in source]
    if before[:len(after)]==after:return []
    if after[:len(before)]!=before:raise ValueError('双方内容已分叉，保留各自版本')
    delta=source[len(before):]
    if delta and delta[0][0]!='user':raise ValueError('上轮回复仍在变化，请稍后再同步')
    return delta


def encode(entry):
    return (json.dumps(entry,ensure_ascii=False,separators=(',',':'))+'\n').encode()


def make_id(sid,index):
    return str(uuid.uuid5(uuid.UUID(sid),'Relay/message/'+str(index)))


def codex(file,sid,cwd,rows,offset=0):
    """Only synthetic event pairs. No developer/system context, credentials or tool payloads."""
    with file.open('ab') as f:
        def put(time,kind,**payload):
            f.write(encode(dict(timestamp=time,type=kind,payload=payload)))
        if not offset:
            put(rows[0][2],'session_meta',id=sid,timestamp=rows[0][2],cwd=cwd,originator='codex_cli_rs',
                cli_version='0.0.0',source='cli',model_provider='openai',base_instructions=dict(text=''))
        turn=None
        for n,(role,text,when) in enumerate(rows,offset):
            user=role=='user'
            if user:
                turn=make_id(sid,n)
                put(when,'event_msg',type='task_started',turn_id=turn,collaboration_mode_kind='default')
            phase={} if user else dict(phase='final_answer')
            put(when,'response_item',type='message',role=role,
                content=[dict(type='input_text' if user else 'output_text',text=text)],**phase)
            if user:put(when,'event_msg',type='user_message',message=text,images=[],local_images=[],text_elements=[])
            else:put(when,'event_msg',type='agent_message',message=text,**phase)
            if n+1==len(rows)+offset or rows[n+1-offset][0]=='user':
                put(when,'event_msg',type='task_complete',turn_id=turn,last_agent_message=None if user else text)


def claude(file,sid,cwd,rows,offset=0,parent=None):
    with file.open('ab') as f:
        for n,(role,text,when) in enumerate(rows,offset):
            item=make_id(sid,n)
            msg=dict(role=role,content=text)
            if role=='assistant':
                msg.update(id='msg_'+item.replace('-',''),type='message',model='<synthetic>',
                           content=[dict(type='text',text=text)],stop_reason='end_turn',stop_sequence=None,
                           usage=dict(input_tokens=0,output_tokens=0))
            f.write(encode(dict(parentUuid=parent,isSidechain=False,userType='external',cwd=cwd,
                                sessionId=sid,type=role,message=msg,uuid=item,timestamp=when)))
            parent=item
    return parent
