// Keep animation timing independent of account, file and network operations.
export function feedback(){
  const dialog=document.getElementById('dialog')
  const toast=document.getElementById('toast')
  const quiet=matchMedia('(prefers-reduced-motion: reduce)')
  const running=new WeakMap()
  function enter(el,delay=0,dx=0,dy=6,duration=280){
    if(!el||el.hidden||quiet.matches)return
    running.get(el)?.cancel()
    const animation=el.animate([
      {opacity:0,translate:dx+'px '+dy+'px'},
      {opacity:1,translate:'0 0'}
    ],{duration,delay,fill:'backwards',easing:'cubic-bezier(.18,.74,.2,1)'})
    running.set(el,animation)
  }
  function rows(nodes,delay=0,step=22){
    let i=0
    for(const node of nodes){
      if(node.hidden||node.type==='hidden')continue
      const chat=node.classList.contains('bubble')
      const dx=chat?(node.classList.contains('user')?9:-9):0
      enter(node,delay+Math.min(i++*step,124),dx,chat?3:6)
      if(i>=32)break
    }
  }

  // Observe only the dialog. A spinner can resolve in the same turn as
  // showModal, or be replaced later while the current title stays in place.
  let lastTitle=''
  new MutationObserver(changes=>{
    if(!dialog.open){lastTitle='';return}
    if(quiet.matches)return
    const heading=dialog.querySelector('.dlghead h2')
    const body=dialog.querySelector('.dlgbody')
    if(!body)return
    const replaced=changes.some(c=>c.target===dialog&&Array.from(c.addedNodes).some(n=>n===body))
    const targets=new Set(changes.map(c=>c.target))
    if(replaced){
      const repeated=lastTitle===heading.textContent
      lastTitle=heading.textContent
      if(!repeated)enter(heading,20,-8,0)
      if(repeated&&body.querySelector('.toggle'))return
    }
    if(replaced||targets.has(body)){
      const group=body.firstElementChild
      const items=group?.matches('.stack,.mergeSheet,.strip')?group.children:body.children
      rows(items,replaced?42:0)
    }
    for(const el of targets){
      if(!dialog.contains(el)||el===dialog)continue
      if(el.matches('#quick,#hits,#cxList,#unionList')){
        // Never fade out all existing results while the user is typing.
        if(replaced)rows(el.children,50,10)
        else enter(el.firstElementChild,0,0,3,144)
      }else if(el.matches('#unionCount,#chosenCount')&&!replaced)enter(el,0,0,3,154)
      else if(el.matches('.readable,#noteText')&&!el.hidden)enter(el,0,4,0)
      else if(el.matches('#help,.strip')&&!replaced)rows(el.children)
    }
    if(replaced||targets.has(body)||targets.has(dialog.querySelector('.dlgfoot'))){
      rows(dialog.querySelectorAll('.dlgfoot>button,.totals>button'),68,24)
    }
    const messages=body.querySelector('#messages')
    if(messages&&(replaced||targets.has(body)||targets.has(messages))){
      // Chat opens at the bottom but earlier messages are prepended.
      const tail=Array.from(messages.children)
      rows(targets.has(messages)?tail.slice(0,5):tail.slice(-5),32,36)
    }
    if(replaced||targets.has(body.querySelector('.strip'))){
      body.querySelectorAll('.bar').forEach((bar,i)=>bar.style.setProperty('--day-delay',i*35+'ms'))
    }
  }).observe(dialog,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','open']})

  // Switches are rebuilt after a successful write. Compare the rendered
  // states rather than playing a success gesture in response to a click.
  const switches=new Map()
  const watch=new MutationObserver(()=>{
    const next=new Map()
    for(const el of document.querySelectorAll('.toggle[role=switch]')){
      const id=el.dataset.action,on=el.getAttribute('aria-checked')
      if(!quiet.matches&&switches.has(id)&&switches.get(id)!==on)el.classList.add('switched')
      next.set(id,on)
    }
    switches.clear()
    for(const [id,on] of next)switches.set(id,on)
  })
  for(const el of [document.getElementById('footer'),document.getElementById('main'),dialog]){
    watch.observe(el,{childList:true})
  }
  new MutationObserver(()=>{
    if(quiet.matches)return
    const clock=toast.getAnimations().find(a=>a.animationName==='toast-life')
    if(clock)clock.currentTime=0
    enter(toast,0,0,7,208)
  }).observe(toast,{childList:true})
  document.addEventListener('click',e=>{
    if(quiet.matches)return
    const b=e.target.closest('button:enabled')
    if(!b||b.closest('#intro'))return
    if(b.matches('[data-action=copyNote],[data-action=copyOpen],[data-action=refresh]')){
      const icon=b.querySelector('.ico')
      if(icon)icon.animate([{scale:1},{scale:.77},{scale:1}],{duration:215,easing:'ease-out'})
    }

    // Keep the real disabled state under the control of the form.
    setTimeout(()=>{
      if(!quiet.matches&&b.isConnected&&b.hasAttribute('aria-busy'))b.classList.add('working')
    },180)
  },true)
}
