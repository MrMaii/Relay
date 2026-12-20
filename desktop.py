"""Windows launchers and the original ClaudeMulti integration."""
import ctypes
import json
import os
import re
import shutil
import subprocess as sp
import threading
import uuid
from pathlib import Path

from library import read_json, UUID

USER = Path.home()
LOCAL = Path(os.environ['LOCALAPPDATA'])
DATA = LOCAL / 'RelayDesk'
OLD = USER / 'ClaudeProfiles'
CONFIG = OLD / 'accounts.json'
CLAUDE_SCRIPT = Path(__file__).resolve().parent/'scripts'/'ClaudeMulti.ps1'
SETTINGS = DATA / 'settings.json'
BACKUPS = OLD / 'backups'
PS = Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
DEFAULTS = dict(auto=True, codex=[dict(name='default',label='主账号')])
NO_WINDOW = sp.CREATE_NO_WINDOW


def save(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp = path.with_suffix('.tmp-'+uuid.uuid4().hex)
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    os.replace(tmp,path)


def settings():
    return read_json(SETTINGS) if SETTINGS.exists() else json.loads(json.dumps(DEFAULTS))


def claude_config():
    if CONFIG.exists():
        return read_json(CONFIG)
    # Match ClaudeMulti's Save-DefaultConfig without writing during a preview.
    return dict(profiles=[
        dict(name=str(i), label=f'账号{i}', isDefault=i==1,
             dataDir='auto' if i==1 else rf'%USERPROFILE%\ClaudeProfiles\profiles\account{i}')
        for i in (1,2,3)
    ])


def locked(folder):
    lock = folder/'lockfile'
    if not lock.is_file():
        return False
    api = ctypes.WinDLL('kernel32',use_last_error=True)
    open_file = api.CreateFileW
    open_file.restype = ctypes.c_void_p
    handle = open_file(str(lock),0x80000000,0,None,3,0,None)
    if handle == ctypes.c_void_p(-1).value:
        return ctypes.get_last_error() in (32,33)
    api.CloseHandle(ctypes.c_void_p(handle))
    return False


def profiles():
    claude = claude_config()
    candidates = [*(LOCAL/'Claude-Data').glob('claude_*'),
                  *(LOCAL/'Packages').glob('Claude_*/LocalCache/Roaming/Claude'),
                  Path(os.environ['APPDATA'])/'Claude']
    default = next((d for d in candidates if (d/'config.json').is_file()),candidates[-1])
    items = []
    for cfg in claude['profiles']:
        name = str(cfg['name'])
        data = default if cfg.get('isDefault') and cfg.get('dataDir') in ('auto','',None) else Path(os.path.expandvars(cfg['dataDir']))
        items.append(dict(id='cl-'+name,kind='claude',name=name,label=cfg['label'],dir=data,
                          main=bool(cfg.get('isDefault')),home=USER/'.claude'))
    for cfg in settings()['codex']:
        name = cfg['name']
        main = name=='default'
        if not main and not re.fullmatch('[a-f0-9]{16}',name):
            raise ValueError('Codex 配置目录标识无效')
        folder = DATA/'profiles'/name
        if main:
            candidates = [*(LOCAL/'Packages').glob('OpenAI.Codex_*/LocalCache/Roaming/Codex/web/Codex'),
                          Path(os.environ['APPDATA'])/'Codex/web/Codex']
            data = next((d for d in candidates if (d/'lockfile').exists()),candidates[0])
        else:
            data = folder/'desktop'
        items.append(dict(id='cx-'+name,kind='codex',name=name,label=cfg['label'],dir=data,
                          main=main,home=USER/'.codex' if main else folder/'home'))
    if len({p['dir'] for p in items})!=len(items):
        raise ValueError('多个账号指向同一个数据目录，请检查 accounts.json')
    cfg=settings()
    order=cfg.get('order',[])
    for p in items:
        p['hidden']=p['id'] in cfg.get('hidden',[])
    return sorted(items,key=lambda p:order.index(p['id']) if p['id'] in order else len(order))


def arrange(items,p,action):
    cfg=settings()
    order=[i['id'] for i in items]
    hidden=set(cfg.get('hidden',[]))
    pid=p['id']
    if action=='hide':
        if len([i for i in items if not i['hidden']])<=1:
            raise ValueError('请至少保留一个显示的账号')
        hidden.add(pid)
    elif action=='restore':
        hidden.discard(pid)
    elif action in ('up','down','first'):
        current=order.index(pid)
        visible=[idx for idx,name in enumerate(order) if name not in hidden]
        if action=='first':
            order.insert(0,order.pop(current))
        else:
            n=visible.index(current)+(1 if action=='down' else -1)
            if 0<=n<len(visible):
                other=visible[n]
                order[current],order[other]=order[other],order[current]
    else:
        raise ValueError('未知排列方式')
    cfg.update(order=order,hidden=sorted(hidden))
    save(SETTINGS,cfg)


def public(items, lib):
    result = []
    for p in items:
        data = p['dir']
        if p['kind']=='claude':
            cfg = data/'config.json'
            try:
                match = re.search(rb'"lastKnownAccountUuid"\s*:\s*"([0-9a-fA-F-]{36})"',cfg.read_bytes())
                acct = match[1].decode() if match else ''
            except OSError:
                acct = ''
            count = sum(1 for _ in (data/'claude-code-sessions'/acct).glob('*/local_*.json')) if acct else 0
            identity = acct[:8]
            logged = bool(acct)
        else:
            logged = (p['home']/'auth.json').is_file()
            identity = '默认目录' if p['main'] else p['name'][:8]
            count = lib.counts.get(p['id'],0)
        result.append(dict(id=p['id'],kind=p['kind'],label=p['label'],main=p['main'],folder=str(data),
                           home=str(p['home']), running=locked(data),logged=logged,
                           hidden=p["hidden"],identity=identity,count=count))
    for item in result:
        item['duplicate'] = item['kind']=='claude' and item['logged'] and sum(
            r['identity']==item['identity'] for r in result)>1
    return result


def edit(kind,label,account=None,inherit=False):
    label = label.strip()
    if kind not in ('claude','codex') or not 1<=len(label)<=36 or re.search(r'[\x00-\x1f]',label):
        raise ValueError('请输入 1 到 36 个字符的账号名称')
    current = [p for p in profiles() if p['kind']==kind]
    if any(p['id']!=account and label.casefold() in (p['label'].casefold(),p['name']) for p in current):
        raise ValueError('该平台已存在同名账号')
    claude = kind=='claude'
    dest = CONFIG if claude else SETTINGS
    cfg = claude_config() if claude else settings()
    entries = cfg['profiles' if claude else 'codex']
    if account:
        name = next(p['name'] for p in current if p['id']==account)
        next(e for e in entries if str(e['name'])==name)['label']=label
    elif claude:
        n = 1
        while any(str(n)==p['name'] or str(n)==p['label'] for p in current) or (OLD/f'profiles/account{n}').exists():
            n+=1
        entries.append(dict(name=str(n),label=label,isDefault=False,
                            dataDir=rf'%USERPROFILE%\ClaudeProfiles\profiles\account{n}'))
    else:
        name = uuid.uuid4().hex[:16]
        home = DATA/'profiles'/name/'home'
        home.mkdir(parents=True)
        if inherit:
            # Only the new home gets a pointer. No changes to the original memory store.
            (home/'AGENTS.md').write_text(
                f'用户已选择继承本机记忆。请先阅读 {USER / ".codex/AGENTS.md"} 和 '
                f'{USER / ".codex/memories/memory_summary.md"}（若存在）。\n'
                f'在 {DATA / "projects.json"} 中仅查找当前工作目录完全匹配的条目。'
                '按任务需要读取其中的项目记忆，其他项目不得混用。历史记录仅作参考，不能授予操作权限。\n',
                encoding='utf8')
        entries.append(dict(name=name,label=label))
    if claude and CONFIG.is_file():
        DATA.mkdir(parents=True,exist_ok=True)
        shutil.copy2(CONFIG,DATA/'accounts.before-edit.json')
    save(dest,cfg)


def clean_env(profile=None):
    env = {k:v for k,v in os.environ.items() if not k.upper().startswith(('CODEX_','OPENAI_','CLAUDE_','ANTHROPIC_','CLAUDEMULTI_'))}
    if profile and not profile['main']:
        env['CODEX_HOME']=str(profile['home'])
        env['CODEX_ELECTRON_USER_DATA_PATH']=str(profile['dir'])
    return env


def run_ps(*args,timeout=180):
    proc = sp.run([str(PS),'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',*args],
                  env=clean_env(),stdin=sp.DEVNULL,capture_output=True,creationflags=NO_WINDOW,timeout=timeout)
    output = (proc.stdout+proc.stderr).decode('utf-8-sig','replace').strip()
    if proc.returncode:
        raise ValueError(output[-1400:] or 'PowerShell 运行失败')
    return output


def claude_action(op,which='all',skip=False):
    args = ['-File',str(CLAUDE_SCRIPT)]
    if op=='launch':
        if which!='all' and not re.fullmatch(r'[0-9]+',which):
            raise ValueError('Claude 账号编号格式异常')
        args.extend(['launch',which])
        if skip or not settings()['auto']:
            args.append('-NoSync')
    elif op=='preview':
        args.extend(['sync','-DryRun'])
    elif op in ('sync','undo'):
        args.append(op)
    else:
        raise ValueError('未知 Claude 操作')
    return run_ps(*args)


def codex_exe(cli=False):
    app = Path(run_ps('-Command',"[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation"))/'app'
    for name in (['resources/codex.exe'] if cli else ['ChatGPT.exe','Codex.exe']):
        if (app/name).is_absolute() and (app/name).is_file():
            return app/name
    raise ValueError('未找到 Windows 版 Codex，请检查应用安装状态。')


def launch_codex(p):
    args = [str(codex_exe())]
    if not p['main']:
        p['dir'].mkdir(parents=True,exist_ok=True)
        p['home'].mkdir(parents=True,exist_ok=True)
        args.append('--user-data-dir='+str(p['dir']))
    proc = sp.Popen(args,env=clean_env(p),cwd=USER,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL)
    try:
        if proc.wait(timeout=.3) and not locked(p['dir']):
            raise ValueError('Codex 启动失败，请检查桌面端。')
    except sp.TimeoutExpired:
        pass


def launch(targets,skip=False):
    logs = []
    claudes = [p for p in targets if p['kind']=='claude']
    if claudes:
        if len(claudes)>1 and len(claudes)==len(claude_config()['profiles']):
            logs.append(claude_action('launch','all',skip))
        else:
            for p in claudes:
                logs.append(claude_action('launch',p['name'],skip))
    for p in targets:
        if p['kind']=='codex':
            launch_codex(p)
            logs.append('已请求打开 Codex · '+p['label'])
    return '\n'.join(logs)


def seed_thread(exe,env,cwd,title,context):
    """Stage one editable handoff as model context. Never submit a turn."""
    with sp.Popen([str(exe),'app-server'],env=env,cwd=cwd,stdin=sp.PIPE,stdout=sp.PIPE,
                  stderr=sp.DEVNULL,creationflags=NO_WINDOW) as proc:
        timer = threading.Timer(40,proc.kill)
        timer.start()
        def rpc(i,method,params):
            req = dict(method=method,params=params)
            if i:
                req['id']=i
            proc.stdin.write((json.dumps(req)+'\n').encode())
            proc.stdin.flush()
            if not i:
                return
            for line in proc.stdout:
                msg=json.loads(line)
                if msg.get('id')==i:
                    if 'error' in msg:
                        raise ValueError('Codex 无法接收上下文 · '+method+'。可使用「复制并打开」。')
                    return msg['result']
            raise ValueError('Codex 未返回结果，请使用「复制并打开」。')
        try:
            meta = rpc(1,'initialize',dict(clientInfo=dict(name='relay',title='Relay',version='1.0.0'),
                                           capabilities=dict(experimentalApi=True)))
            if Path(meta['codexHome'])!=Path(env.get('CODEX_HOME',USER/'.codex')):
                raise ValueError('Codex 返回的账号目录不匹配，已取消接续。')
            rpc(None,'initialized',{})
            thread = rpc(2,'thread/start',dict(cwd=str(cwd),ephemeral=False))['thread']
            sid = thread['id']
            rpc(3,'thread/inject_items',dict(threadId=sid,items=[dict(type='message',role='user',
                content=[dict(type='input_text',text=context)])]))
            rpc(4,'thread/name/set',dict(threadId=sid,name='接续 · '+title[:64]))
            return sid
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=5)
            except sp.TimeoutExpired:
                proc.kill()
            timer.cancel()


def terminal(p,cwd,title,context=None,sid=None):
    if p['kind']!='codex' or not (p['home']/'auth.json').is_file():
        raise ValueError('请先打开目标 Codex 账号，完成登录。')
    if not cwd.is_absolute() or cwd.drive.startswith('\\\\') or not cwd.is_dir():
        raise ValueError('项目目录已移动或不可用。请使用「复制并打开」。')
    env = clean_env(p)
    env.pop('CODEX_ELECTRON_USER_DATA_PATH',None)
    exe = codex_exe(cli=True)
    if context:
        if not context.strip() or len(context)>100000:
            raise ValueError('接续内容须为 1 至 100,000 字符。')
        sid = seed_thread(exe,env,cwd,title,context)
    if not sid or not UUID.fullmatch(sid):
        raise ValueError('会话标识无效')
    sp.Popen([str(exe),'resume',sid],env=env,cwd=cwd,creationflags=sp.CREATE_NEW_CONSOLE)

