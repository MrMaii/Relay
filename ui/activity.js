// One live desktop operation. Closing its dialog only minimises the view.
// Deferred results keep the exact report that belonged to that operation.
export function activityPanel({dialog,modal,button,icon,esc,notify}){
  const island=document.getElementById('activity')
  const control=island.querySelector('[data-action=activity]')
  const caption=control.querySelector('b'),meter=control.querySelector('small')
  const badge=control.querySelector('.taskRing')
  const reports=[]
  let active
  const foreground=()=>dialog.open&&!!dialog.querySelector('#jobText')
  function render(){
    const current=active||reports[0]
    island.hidden=!current||!!(active&&(foreground()||active.wait))
    if(island.hidden)return
    const stopping=active?.stopping
    const title=stopping?'本组完成后停止':current.title
    const count=active?(active.total?active.done+' / '+active.total:''):(reports.length>1?reports.length+' 份结果':'查看')
    const state=active?'running':current.warning?'warning':'done'
    if(island.dataset.state!==state){
      island.dataset.state=state
      badge.innerHTML=active?'':icon(current.warning?'arrow-up-right':'check')
    }
    island.classList.toggle('measured',!!active?.total)
    island.style.setProperty('--fill',active?.total?Math.min(1,active.done/active.total):0)
    if(caption.textContent!==title)caption.textContent=title
    if(meter.textContent!==count)meter.textContent=count
    control.title=active?.label||title
    control.setAttribute('aria-label','查看 · '+title+' '+count)
  }
  function paint(){
    if(!foreground())return render()
    const {label,done,total,stopping}=active
    const track=dialog.querySelector('progress')
    dialog.querySelector('#jobText').textContent=label
    dialog.querySelector('#jobCount').textContent=total?done+' / '+total:''
    if(total){track.max=total;track.value=done}
    else track.removeAttribute('value')
    const stop=dialog.querySelector('[data-action=stopSync]')
    if(stop&&stopping){stop.disabled=true;stop.textContent='正在停止…'}
  }
  function open(){
    if(!active){
      const next=reports.shift()
      render()
      return next?.show()
    }
    if(!foreground()){
      modal(active.title,'<div class="job"><div class="between"><span id="jobText" role="status"></span><b id="jobCount"></b></div>'+
        '<progress aria-label="操作进度"></progress></div>',
        (active.canStop?button('stopSync','本组完成后停止'):'')+button('minimizeTask','后台运行','chevron-right','btn primary'))
    }
    render();paint()
  }
  async function run(title,work,{canStop=false,compact=false}={}){
    if(active)return notify('有操作正在进行，可从下方查看进度。')
    const job=active={title,canStop,done:0,total:0,label:'正在准备…',wait:compact,stopping:false,
      update(label,done=0,total=0){
        if(active!==job)return
        Object.assign(job,{label,done,total})
        paint()
      }}
    let delay
    if(compact){
      delay=setTimeout(()=>{job.wait=false;render()},230)
      render()
    }else open()
    let result
    try{result=await work(job)}
    catch(e){
      result={title:'操作未完成',warning:true,show:()=>modal('操作未完成','<pre>'+esc(e.message)+'</pre>',button('close','关闭'))}
    }finally{clearTimeout(delay)}
    const onScreen=foreground()
    active=null
    if(onScreen)result.show()
    else if(result.brief&&!dialog.open&&!reports.length)notify(result.title,result.warning)
    else reports.push(result)
    render()
  }
  return {
    get busy(){return !!active},
    run,open,render,
    dismiss(){if(!active){reports.shift();render()}},
    stop(){
      if(!active?.canStop)return
      active.stopping=true
      active.label='等待当前组完成，不再启动下一组。'
      paint()
    }
  }
}