"""Real Codex app-server and isolated Claude Code registry, no credentials or generation."""
from pathlib import Path
from fixtures import sandbox, profile, rollout, append, message
from unittest.mock import patch
import json
import re
import sys
import uuid


def identifier():
    return str(uuid.uuid4())


def put(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(value, ensure_ascii=False), encoding='utf8')


def claude(root, items):
    n=str(len(items))
    folder=root/('claude-'+n)
    user,org=identifier(),identifier()
    put(folder/'config.json',dict(lastKnownAccountUuid=user,lastActiveOrgUuid=org))
    leaf=folder/'claude-code-sessions'/user/org
    leaf.mkdir(parents=True)
    item=dict(id='cl-'+n,kind='claude',label='Claude '+n,home=root/'user'/'.claude',
              dir=folder,hidden=False,main=False,name=n)
    items.append(item)
    return item,leaf


def seed(p,leaf,cwd,prompt='蓝色的光',reply='第一条回复'):
    session='local_'+identifier()
    sid=identifier()
    body=p['home']/'projects'/re.sub('[^a-zA-Z0-9]','-',str(cwd))/(sid+'.jsonl')
    body.parent.mkdir(parents=True,exist_ok=True)
    prefix=dict(sessionId=sid,cwd=str(cwd),isSidechain=False,timestamp='2026-06-01T04:00:03.000Z')
    first=identifier()
    append(body,[dict(prefix,type='user',uuid=first,parentUuid=None,message=dict(role='user',content=prompt)),
                 dict(prefix,type='user',uuid=identifier(),isMeta=True,message=dict(role='user',content='PRIVATE_META')),
                 dict(prefix,type='assistant',uuid=identifier(),parentUuid=first,message=dict(role='assistant',content=[
                     dict(type='thinking',thinking='PRIVATE_THINKING'),
                     dict(type='text',text='  <system-reminder>PRIVATE_CONTEXT</system-reminder>'),
                     dict(type='text',text=reply),dict(type='text',text='PRIVATE_HIDDEN',isHidden=True)])),
                 dict(prefix,type='user',uuid=identifier(),isCompactSummary=True,message=dict(role='user',content='PRIVATE_SUMMARY')),
                 dict(prefix,type='user',uuid=identifier(),message=dict(role='user',content=[
                     dict(type='tool_result',content='PRIVATE_TOOL')]))])
    file=leaf/(session+'.json')
    put(file,dict(recordKind='ccd',sessionId=session,cliSessionId=sid,cwd=str(cwd),title=prompt,
                  createdAt=1780286401000,lastActivityAt=1780286403000,isArchived=False,
                  bridgeSessionIds=['PRIVATE_BRIDGE'],sessionPermissionUpdates=['PRIVATE_PERMS']))
    return sid,body,file


def run(root, relay, items):
    desk,cx=relay.desk,relay.cx
    a,la=claude(root,items)
    b,lb=claude(root,items)
    x=profile(root,items,'Codex 一')
    y=profile(root,items,'Codex 二')
    z,lz=claude(root,items)
    cwd=root/'设计 测试'
    cwd.mkdir()
    s1,body,file=seed(a,la,cwd)
    s2,body2,file2=seed(a,la,cwd,'第二个话题')
    outsider,_,_=seed(z,lz,cwd,'禁止导入')
    cfg={f:f.read_bytes() for p in items for name in ['config.json','config.toml']
         if (f:=(p['dir'] if p['kind']=='claude' else p['home'])/name).exists()}

    def request(op,**kw):return relay.api(dict(op=op,**kw))
    def preview(*people,unify=False,**kw):
        args=dict(members=[p['id'] for p in people]) if unify else dict(source=people[0]['id'],target=people[1]['id'])
        return request('projectPreview',**args,**kw)
    def apply(view,**args):
        selected=[g['id'] for g in view['projects'] if g['copy'] or g['create'] or g['attach'] or g.get('restore')]
        total=request('projectBegin',token=view['token'],selected=selected,expandProjects=True,**args)['total']
        assert total,view
        parts=[request('projectStep',token=view['token'],remaining=k) for k in range(total,0,-1)]
        errors=[e for r in parts for e in r['errors']]
        assert not errors,errors
        assert all(r['ok'] and r['desktop'] for r in parts[-1]['reports']),parts[-1]['reports']
        return parts
    def expect_error(call):
        try:call()
        except ValueError:return
        raise AssertionError('unsafe operation accepted')
    def registry(leaf):return {json.loads(f.read_text('utf8'))['cliSessionId']:f for f in leaf.glob('local_*.json')}
    def protect():
        for f,data in cfg.items():assert f.read_bytes()==data
        assert set(registry(lz))=={outsider} and set(registry(la))=={s1,s2}
        assert not any((i['home']/'auth.json').exists() for i in items)
    expect_error(lambda:preview(x,x,unify=True))
    expect_error(lambda:preview(a,unify=True))
    expect_error(lambda:preview(x,dict(id='bad'),unify=True))
    print('PASS · explicit member validation',flush=True)
    view=preview(a,x)
    group,=view['projects']
    assert group['create']==1 and group['copy']==2 and group['roots']==[str(cwd)] and len(group['sessions'])==2,view
    assert not cx.LEDGER.exists() and not cx.metadata(x) and not list(lb.glob('*.json'))
    expect_error(lambda:request('projectBegin',token=view['token'],selected=[group['id']],sessions=['fake']))
    selected=next(c['id'] for c in group['sessions'] if c['title']=='蓝色的光')
    receipt=apply(view,sessions=[selected])
    assert receipt[-1]['reports'][0]['verified']==1
    assert list(cx.metadata(x))==[s1]
    saved=cx.metadata(x)[s1]
    assert saved['project_id'] and cx.catalog(x['home'])[saved['project_id']]['roots']==[str(cwd)]
    dest=Path(saved['rollout_path'])
    assert 'PRIVATE_' not in dest.read_text('utf8')
    cli=desk.codex_exe(cli=True)
    with cx.server(x,cli) as rpc:
        data=rpc('thread/turns/list',threadId=s1,limit=5)['data']
        visible=json.dumps(data,ensure_ascii=False)
        assert '蓝色的光' in visible and '第一条回复' in visible,visible[:800]
        assert len(rpc('thread/list',projectId=saved['project_id'])['data'])==1
    protect()
    remaining,=preview(a,x)['projects']
    assert remaining['copy']==1 and remaining['create']==0,remaining
    print('PASS · Claude → Codex, native turn readback, selected session, sidebar and exclusion',flush=True)
    other=root/'Workspace B'
    other.mkdir()
    with cx.server(x,cli) as rpc:
        pid=rpc('project/create',name='保留名称',roots=[dict(path=str(other))],
                idempotencyKey=identifier(),metadata={})['project']['id']
        sid,roll=rollout(x,other,9)
        cx.index(rpc,sid,roll,'测试 9',lambda:cx.set_project(rpc,x,sid,pid),register=True)
    original=roll.read_bytes()
    view=preview(x,b)
    assert len(view['projects'])==2,view
    gid=next(g for g in view['projects'] if g['name']=='保留名称')
    receipt=apply(view,sessions=[gid['sessions'][0]['id']])
    assert set(registry(lb))=={sid}
    entry=json.loads(registry(lb)[sid].read_text('utf8'))
    assert entry['bridgeSessionIds']==[] and entry['sessionId']==registry(lb)[sid].stem
    assert entry['cwd']==str(other)
    path,=list((b['home']/'projects').glob('*/'+sid+'.jsonl'))
    rows=[json.loads(line) for line in path.read_text('utf8').splitlines()]
    assert [r['type'] for r in rows]==['user','assistant'] and rows[0]['parentUuid'] is None
    assert rows[-1]['parentUuid']==rows[0]['uuid'] and '合成的第 9 份回复' in path.read_text('utf8')
    assert roll.read_bytes()==original
    assert not any(g['copy'] for g in preview(b,x)['projects'])
    assert not any(g['copy'] for g in preview(x,b)['projects'] if g['name']=='保留名称')
    protect()
    print('PASS · Codex → Claude registry, matching folder and transcript chain, no echo',flush=True)
    with patch.object(desk,'locked',lambda path:path==x['dir']):
        v=preview(b,x)
        assert v['previewOnly']
        expect_error(lambda:request('projectBegin',token=v['token'],selected=[v['projects'][0]['id']]))
    v=preview(a,b,y,unify=True)
    assert set(q['id'] for q in v['accounts'])=={a['id'],b['id'],y['id']}
    assert all('禁止导入' not in str(g) for g in v['projects'])
    apply(v)
    assert set(cx.metadata(y))=={s1,s2,sid}
    assert set(registry(lb))=={s1,s2,sid} and set(registry(la))=={s1,s2,sid}
    assert 'PRIVATE_BRIDGE' not in registry(lb)[s1].read_text('utf8')
    assert '保留名称' in [q['name'] for q in cx.catalog(y['home']).values()]
    assert not any(g['copy'] for g in preview(a,b,y,unify=True)['projects'])
    assert set(cx.metadata(x))=={s1,sid} and set(registry(lz))=={outsider}
    print('PASS · three selected accounts, mixed union, no scope widening or echo',flush=True)
    result=request('undoUnified',run=v['token'])
    assert set(registry(lb))=={sid} and set(registry(la))=={s1,s2},result
    assert all(q['archived'] for q in cx.metadata(y).values())
    assert body.is_file() and body2.is_file() and path.is_file()
    protect()
    print('PASS · run undo preserves original profiles and older imports',flush=True)

    # A later continuation must append exactly once without erasing native history.
    append(roll,message(13))
    v=preview(x,b)
    forward=next(g for g in v['projects'] if g['name']=='保留名称')
    assert len(forward['sessions'])==1,v
    apply(v,sessions=[forward['sessions'][0]['id']])
    prior=path.read_bytes()
    assert '合成的第 13 份回复' in prior.decode()
    assert not any(g['copy'] for g in preview(x,b)['projects'] if g['name']=='保留名称')
    print('PASS · same platform identity, cross-platform progress appends once',flush=True)
    def continue_chat(f,sid,cwd,body):
        parent=json.loads(f.read_text('utf8').splitlines()[-1])['uuid']
        for role,value in [('user',body),('assistant','正在继续会话')]:
            now=identifier()
            append(f,[dict(type=role,cwd=str(cwd),timestamp='2026-12-01T12:11:05Z',sessionId=sid,
                           uuid=now,parentUuid=parent,message=dict(role=role,content=value))])
            parent=now
    continue_chat(path,sid,other,'从 Claude 再次接续')
    v=preview(b,x)
    apply(v)
    assert roll.read_bytes().startswith(original) and '从 Claude 再次接续' in roll.read_text('utf8')
    assert not any(g['copy'] for g in preview(b,x)['projects'])
    with cx.server(x,cli) as rpc:
        data=rpc('thread/turns/list',threadId=sid,limit=10)['data']
        assert '从 Claude 再次接续' in json.dumps(data,ensure_ascii=False)
    print('PASS · round-trip append into original Codex project, native latest page',flush=True)
    append(roll,message(17))
    continue_chat(path,sid,other,'分支修改')
    original_left=path.read_bytes()
    original_right=roll.read_bytes()
    conflict=preview(b,x)
    assert not any(g['copy'] for g in conflict['projects']) and '分叉' in str(conflict)
    assert '分叉' in str(preview(x,b))
    result=request('undoUnified',run=v['token'])
    assert path.read_bytes()==original_left and roll.read_bytes()==original_right
    print('PASS · conflicts preserved both directions and undo after edits',flush=True)
    v=preview(a,x)
    group=next(g for g in v['projects'] if g['copy']>0)
    total=request('projectBegin',token=v['token'],selected=[group['id']])['total']
    continue_chat(body2,s2,cwd,'预览之后又发生了变化')
    step=request('projectStep',token=v['token'],remaining=total)
    assert step['errors'] and not step['done'] and s2 not in cx.metadata(x)
    v=preview(a,x)
    total=request('projectBegin',token=v['token'],selected=[group['id']])['total']
    config=a['dir']/'config.json'
    oldconfig=config.read_bytes()
    put(config,dict(lastKnownAccountUuid=identifier(),lastActiveOrgUuid=identifier()))
    expect_error(lambda:request('projectStep',token=v['token'],remaining=total))
    config.write_bytes(oldconfig)
    assert s2 not in cx.metadata(x)
    print('PASS · stale preview, changed source login, no writes',flush=True)
    # Two providers on both sides. All selected receive the same visible text.
    k,lk=claude(root,items)
    m,lm=claude(root,items)
    qa=profile(root,items,'Alpha')
    qb=profile(root,items,'Beta')
    sc,_,_=seed(k,lk,cwd,'两端同时统一')
    with cx.server(qa,cli) as rpc:
        pid=rpc('project/create',name='原生项目',roots=[dict(path=str(other))],
                idempotencyKey=identifier(),metadata={})['project']['id']
        sx,fx=rollout(qa,other,23)
        cx.index(rpc,sx,fx,'新项目',lambda:cx.set_project(rpc,qa,sx,pid),register=True)
    v=preview(k,qa,m,qb,unify=True)
    apply(v)
    expected={sc,sx}
    for c in (qa,qb):
        assert set(cx.metadata(c))==expected and all(v['project_id'] for v in cx.metadata(c).values())
    for leaf in (lk,lm):assert set(registry(leaf))==expected
    repeat=preview(k,qa,m,qb,unify=True)
    assert not any(g['copy'] for g in repeat['projects']),repeat
    assert not any(g['issues'] for g in repeat['projects']),repeat
    assert (request('transferHistory')['run'])==v['token']
    print('PASS · two Codex + two Claude accounts, full union and repeat',flush=True)
    result=request('undoUnified',run=v['token'])
    assert set(registry(lk))=={sc} and not registry(lm)
    assert not any((k['home']/'projects').glob('*/'+sx+'.jsonl'))
    assert fx.read_bytes() and not cx.metadata(qa)[sx]['archived']
    protect()
    print('PASS · full mixed rollback preserves original logins and originals',flush=True)

    # Simulate a fully valid file copy followed by a locked registry.
    import claude_index as cl
    test,lt=claude(root,items)
    view=preview(qa,test)
    choices={g['name']:g for g in view['projects']}
    failure=choices['原生项目']
    total=request('projectBegin',token=view['token'],selected=[failure['id']])['total']
    replace=cl.replace
    def fail_index(target,staged,expected):
        if target.parent==lt:raise OSError('模拟索引被占用')
        replace(target,staged,expected)
    with patch.object(cl,'replace',fail_index):
        part=request('projectStep',token=view['token'],remaining=total)
    assert not part['done'] and '模拟索引被占用' in str(part['errors'])
    assert not registry(lt) and not any((test['home']/'projects').glob('*/'+sx+'.jsonl'))
    assert not cx.pending(cx.batches()[-1])
    print('PASS · mid-transfer registry failure rolls back new shared transcript',flush=True)
    assert any(g['copy'] for g in preview(qa,test)['projects'])
    for source,target in [(k,qa),(qa,m)]:
        optout=preview(source,target)
        assert optout['recoverable']==1 and not any(g.get('restore') for g in optout['projects']),optout
        v=preview(source,target,restoreUndone=True)
        recover,=[g for g in v['projects'] if g.get('restore')]
        assert recover['sessions'][0]['op']=='restore',v
        expect_error(lambda:request('projectBegin',token=v['token'],selected=[recover['id']]))
        part=apply(v,restoreUndone=True,sessions=[recover['sessions'][0]['id']])
        if target==qa:
            assert not cx.metadata(qa)[sc]['archived'] and part[-1]['restored']==1
            assert cx.metadata(qa)[sc]['project_id']
        else:assert sx in registry(lm) and part[-1]['claudeDone']==1
        request('undoUnified',run=v['token'])
    assert not registry(lm) and cx.metadata(qa)[sc]['archived']
    assert not any((m['home']/'projects').glob('*/'+sx+'.jsonl'))
    print('PASS · opt-in recovery both directions, restore only the selected session, undo again',flush=True)

    # All references to a shared transcript must participate before it can
    # be extended. Then add a fifth participant after the other side replies.
    import claude_index as cl
    source,ls=claude(root,items)
    fellow,lf=claude(root,items)
    lhs=profile(root,items,'甲')
    rhs=profile(root,items,'乙')
    sid_l,mark,_=seed(source,ls,cwd,'跨端继续')
    with cx.server(lhs,cli) as rpc:
        pid=rpc('project/create',name='设备图',roots=[dict(path=str(other))],
                idempotencyKey=identifier(),metadata={})['project']['id']
        sid_r,body_r=rollout(lhs,other,23)
        cx.index(rpc,sid_r,body_r,'光源',lambda:cx.set_project(rpc,lhs,sid_r,pid),register=True)
    all_four=source,lhs,fellow,rhs
    apply(preview(*all_four,unify=True))
    shared=cl.transcript(source['home'],str(other),sid_r)
    common=shared.read_bytes()
    original_pointers={f:f.read_bytes() for f in [registry(leaf)[sid_r] for leaf in (ls,lf)]}
    append(body_r,message(27))
    solo=preview(lhs,source)
    assert '共用正文' in str(solo) and not any(g['copy'] for g in solo['projects'])
    with patch.object(desk,'locked',lambda path:path==fellow['dir']):
        locked=preview(*all_four,unify=True)
        assert '共用正文' in str(locked) and shared.read_bytes()==common
    refresh=preview(*all_four,unify=True)
    assert sum(g['copy'] for g in refresh['projects'])==3,refresh
    apply(refresh)
    assert shared.read_bytes().startswith(common)
    assert shared.read_text('utf8').count('合成的第 27 份回复')==1
    assert all(json.loads(f.read_bytes())['completedTurns']==2 for f in original_pointers)
    print('PASS · all shared readers explicitly selected, busy or omitted readers protected',flush=True)
    late=profile(root,items,'新加入')
    continue_chat(mark,sid_l,cwd,'从另一端增加一轮')
    latest=preview(*all_four,late,unify=True)
    apply(latest)
    for x in (lhs,rhs,late):
        db=cx.metadata(x)
        assert db[sid_r]['project_id'] and db[sid_l]['project_id']
        txt=Path(db[sid_l]['rollout_path']).read_text('utf8')
        assert '从另一端增加一轮' in txt and '合成的第 27 份回复' in Path(db[sid_r]['rollout_path']).read_text('utf8')
    repeat=preview(*all_four,late,unify=True)
    assert not repeat['warnings'] and not any(g['issues'] or g['copy'] for g in repeat['projects']),repeat
    print('PASS · new account receives the newest turns in one union, repeated union has no conflicts',flush=True)
    request('undoUnified',run=latest['token'])
    request('undoUnified',run=refresh['token'])
    assert all(f.read_bytes()==data for f,data in original_pointers.items())
    assert shared.read_bytes()==common and '合成的第 27 份回复' in body_r.read_text('utf8')
    assert '从另一端增加一轮' in mark.read_text('utf8')
    print('PASS · reverse two mixed runs, complete shared-body rollback while preserving both sources',flush=True)

    # Nested working folders must inherit a unique, most specific project
    # and never fall back to Recent. A tie is a warning, not a guess.
    import exchange
    sub=other/'设计包'
    leaf=sub/'客户端'
    leaf.mkdir(parents=True)
    nest,ln=claude(root,items)
    bucket=profile(root,items,'子目录')
    child,_,_=seed(nest,ln,leaf,'子项目')
    with cx.server(bucket,cli) as rpc:
        ids=[]
        for parent,d in (('外层',other),('内层',sub)):
            ids.append(rpc('project/create',name=parent,roots=[dict(path=str(d))],
                        idempotencyKey=identifier(),metadata={})['project']['id'])
    known=list(cx.catalog(bucket['home']).values())
    inner=next(part for part in known if part['name']=='内层')
    expect_error(lambda:exchange.same_group(str(leaf),known+[dict(inner,id='conflict')]))
    nestview=preview(nest,bucket)
    group,=nestview['projects']
    assert group['name']=='内层' and group['create']==0,nestview
    apply(nestview)
    assert cx.metadata(bucket)[child]['project_id']==ids[-1]
    print('PASS · nearest existing desktop project, nested working directory and ambiguity protection',flush=True)

    _,_,_=seed(nest,ln,leaf,'另一条 Claude 记录')
    with cx.server(bucket,cli) as rpc:
        own,own_file=rollout(bucket,leaf,37)
        cx.index(rpc,own,own_file,'本地 Codex 记录',lambda:cx.set_project(rpc,bucket,own,ids[-1]),register=True)
    cold=profile(root,items,'未同步过')
    with patch.object(desk,'locked',lambda path:path==nest['dir']):
        check=preview(nest,bucket,cold,unify=True)
        part,=[g for g in check['projects'] if g['name']=='内层']
        assert part['threads']==3,part
    print('PASS · project count is the union of native, shared and cross-platform sessions with a read-only source',flush=True)

    import exchange_text as tx
    checkfile=root/'filter.jsonl'
    append(checkfile,[
        dict(type='session_meta',payload=dict(id=own)),
        dict(type='event_msg',payload=dict(type='user_message',message='为什么')),
        dict(type='event_msg',payload=dict(type='item_completed',item=dict(type='UserMessage',content=[
            dict(type='input_text',text='为什么'),dict(type='text',text='PRIVATE',isHidden=True)]))),
        dict(type='event_msg',payload=dict(type='agent_message',message='PRIVATE',isVisible=False)),
        dict(type='event_msg',payload=dict(type='agent_message',message='PRIVATE',phase='analysis')),
        dict(type='event_msg',payload=dict(type='item_completed',item=dict(type='AgentMessage',content=[
            dict(type='reasoning',text='PRIVATE'),dict(type='text',text='PRIVATE',isMeta=True),
            dict(type='tool_result',text='PRIVATE'),dict(type='output_text',text='因为')])))])
    turns,_=tx.read(checkfile,'codex',own,'')
    assert [t[:2] for t in turns]==[('user','为什么'),('assistant','因为')],turns
    print('PASS · hidden Codex events, repeated item/legacy messages and mixed tool/reasoning blocks filtered',flush=True)

    # A hidden login has lost its body but still references the same ID. A
    # write to another login must not silently restore this shared content.
    shared_root=cl.transcript(test['home'],str(leaf),own)
    assert not shared_root.exists()
    check=preview(bucket,test)
    project,=[g for g in check['projects'] if g['name']=='内层']
    picked,=[s for s in project['sessions'] if s['title']=='本地 Codex 记录']
    total=request('projectBegin',token=check['token'],selected=[project['id']],sessions=[picked['id']])['total']
    hidden,lh=claude(root,items)
    hidden['hidden']=True
    expect_error(lambda:request('projectStep',token=check['token'],remaining=total))
    assert not shared_root.exists()
    check=preview(bucket,test)
    total=request('projectBegin',token=check['token'],selected=[project['id']],sessions=[picked['id']])['total']
    key='local_'+identifier()
    put(lh/(key+'.json'),dict(recordKind='ccd',sessionId=key,cliSessionId=own,cwd=str(leaf),
            title='失去正文的旧记录',lastActivityAt=1,createdAt=1,isArchived=True))
    part=request('projectStep',token=check['token'],remaining=total)
    assert not part['done'] and '引用缺失的正文' in str(part['errors']),part
    assert not shared_root.exists() and own not in registry(lt)
    blocked=preview(bucket,test)
    assert '引用缺失的正文' in str(blocked) and picked['id'] not in str(blocked)
    print('PASS · hidden orphan pointers protected at preview, after account changes and immediately before file creation',flush=True)


def forks(root,relay,items):
    from library import key
    desk,cx=relay.desk,relay.cx
    a,la=claude(root,items)
    b,lb=claude(root,items)
    x=profile(root,items,'Codex')
    cwd=root/'分支 A'
    cwd.mkdir()
    parent,_,_=seed(a,la,cwd,'父会话')
    child,_,ptr=seed(a,la,cwd,'衍生会话')
    put(ptr,dict(json.loads(ptr.read_bytes()),forkedFromSessionId=parent))
    def request(op,**kw):return relay.api(dict(op=op,**kw))
    def preview(*people,unify=False,**kw):
        args=dict(members=[p['id'] for p in people]) if unify else dict(source=people[0]['id'],target=people[1]['id'])
        return request('projectPreview',**args,**kw)
    def apply(view,**args):
        selected=[g['id'] for g in view['projects'] if g['copy'] or g['create'] or g['attach'] or g.get('restore')]
        total=request('projectBegin',token=view['token'],selected=selected,expandProjects=True,**args)['total']
        assert total,view
        parts=[request('projectStep',token=view['token'],remaining=k) for k in range(total,0,-1)]
        errors=[e for r in parts for e in r['errors']]
        assert not errors,errors
        assert all(r['ok'] and r['desktop'] for r in parts[-1]['reports']),parts[-1]['reports']
        return parts

    def display(account,sid):
        return relay.LIB.chats[key(account+':'+sid)].get('parent')
    relay.refresh(items)
    assert display('claude',child)==key('claude:'+parent)
    view=preview(a,x)
    group,=view['projects']
    picked=next(c['id'] for c in group['sessions'] if c['title']=='衍生会话')
    apply(view,sessions=[picked])
    relay.refresh(items)
    assert set(cx.metadata(x))=={child} and not display(x['id'],child)
    print('PASS · child-only selection does not include a parent or create a dangling connector',flush=True)
    second=preview(a,x)
    apply(second)
    relay.refresh(items)
    assert display(x['id'],child)==key(x['id']+':'+parent),'Missing Claude → Codex branch'
    print('PASS · Claude fork appears after both sessions are present',flush=True)
    # Linkage lives in the local transfer receipt, never the converted chat.
    assert parent.encode() not in Path(cx.metadata(x)[child]['rollout_path']).read_bytes()
    assert not any(g['copy'] for g in preview(a,x)['projects'])
    # A native Codex copy may not carry the opaque Relay-only lineage.
    y=profile(root,items,'接收副本')
    apply(preview(x,y))
    relay.refresh(items)
    assert display(y['id'],child)==key(y['id']+':'+parent)
    print('PASS · verified transfer to a further account retains the branch',flush=True)
    # No guessed relationship if the parent was moved to another project.
    row=relay.LIB.chats[key(x['id']+':'+child)]
    row.pop('parent')
    with patch.dict(row,workspace='unrelated'):
        relay.exchange.display_branches(relay.LIB)
        assert 'parent' not in row
    # Native Codex pair transfers use the destination's undo stack.
    cx.undo(y,cx.latest(y)['id'])
    assert all(row['archived'] for row in cx.metadata(y).values())
    assert relay.unify.last_run()==second['token']
    request('undoUnified',run=second['token'])
    relay.refresh(items)
    assert not display(x['id'],child) and display('claude',child)==key('claude:'+parent)
    print('PASS · different project, no inference · undo removes only the imported parent and its connector',flush=True)
    other=root/'分支 B'
    other.mkdir()
    with cx.server(x,desk.codex_exe(cli=True)) as rpc:
        pid=rpc('project/create',name='分支 B',roots=[dict(path=str(other))],
                idempotencyKey=identifier(),metadata={})['project']['id']
        branch=[]
        for n in (41,42):
            sid,roll=rollout(x,other,n)
            if branch:
                lines=roll.read_bytes().splitlines(keepends=True)
                meta=json.loads(lines[0])
                meta['payload']['forked_from_id']=branch[0]
                roll.write_bytes(json.dumps(meta,ensure_ascii=False).encode()+b'\n'+b''.join(lines[1:]))
            branch.append(sid)
            cx.index(rpc,sid,roll,'测试 '+str(n),lambda:cx.set_project(rpc,x,sid,pid),register=True)
    relay.refresh(items)
    assert display(x['id'],branch[1])==key(x['id']+':'+branch[0])
    view=preview(x,b)
    group=next(g for g in view['projects'] if g['name']=='分支 B')
    apply(view,sessions=[s['id'] for s in group['sessions']])
    relay.refresh(items)
    assert display('claude',branch[1])==key('claude:'+branch[0]),'Missing Codex → Claude branch'
    transcript,=list((b['home']/'projects').glob('*/'+branch[1]+'.jsonl'))
    assert branch[0].encode() not in transcript.read_bytes()
    print('PASS · Codex fork appears when its project reaches Claude',flush=True)

if __name__=='__main__':
    assert sys.argv[1:]==['--native']
    with sandbox(native=True) as env:
        run(*env)
        forks(*env)
