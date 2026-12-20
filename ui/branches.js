
// Keep a chain intact if its root predates the first screen of results.
// Never pull an account or a project outside the user's current filter into it.
export function withParents(rows,limit){
  if(rows.length<=limit)return rows
  const index=new Map(rows.map(r=>[r.id,r]))
  const seen=new Set(),result=[]
  for(let row of rows.slice(0,limit)){
    while(row&&!seen.has(row.id)){
      result.push(row)
      seen.add(row.id)
      row=index.get(row.parent)
    }
  }
  return result
}

// Resolve every parent once, including records received out of order.
// Break just the final link in a corrupt cycle instead of dropping the group.
function forest(records){
  const table=new Map(records.map(row=>[row.id,{row,children:[]}]))
  for(const n of table.values())n.parent=table.get(n.row.parent)
  for(const n of table.values()){
    if(n.done)continue
    const path=[]
    let p=n
    while(p&&!p.visiting&&!p.done){
      p.visiting=true;path.push(p);p=p.parent
    }
    if(p?.visiting)path.at(-1).parent=null
    for(const item of path){item.visiting=false;item.done=true}
  }
  const roots=[]
  for(const n of table.values())(n.parent?.children||roots).push(n)
  const order=[],stack=roots.reverse()
  while(stack.length){
    const n=stack.pop()
    n.level=n.parent?n.parent.level+1:0
    n.index=order.length
    order.push(n)
    for(let i=n.children.length-1;i>=0;i--)stack.push(n.children[i])
  }
  return order
}

// Compute the complete layout independent of the DOM. After the first columns
// a deep subtree folds down, so it never needs an extra horizontal scrollbar.
function positionTree(g){
  const {tree,rows,scroller}=g
  const width=tree.clientWidth,height=scroller.clientHeight
  if(g.width===width&&g.height===height)return
  const gap=Math.max(28,Math.min(78,width*.058))
  const columns=Math.min(g.depth+1,Math.max(1,Math.floor((width+gap)/(210+gap))))
  g.width=width;g.height=height;g.columns=columns;g.first=null
  tree.style.setProperty('--columns',columns)
  tree.style.setProperty('--gap',gap+'px')
  let slots=0
  for(const n of rows){
    n.lane=Math.min(n.level,columns-1)
    n.folded=n.level>n.lane
    n.trunk=n.children.length>0&&n.lane<columns-1
    n.slot=n.trunk?null:slots++
  }
  for(let i=rows.length-1;i>=0;i--){
    const n=rows[i]
    if(n.slot==null){
      const first=n.children[0].slot
      n.slot=Math.min(first+1.5,(first+n.children.at(-1).slot)/2)
    }
    if(n.el)locate(n)
  }
  tree.style.setProperty('--leaves',slots)
  g.pitch=tree.offsetHeight/slots||72
  g.ordered=g.virtual?rows.slice().sort((a,b)=>a.slot-b.slot):rows
}
function locate(n){
  n.el.style.setProperty('--lane',n.lane)
  n.el.style.setProperty('--fold',n.level-n.lane)
  n.el.style.setProperty('--slot',n.slot)
  n.el.classList.toggle('trunk',n.trunk)
}
const resize=new ResizeObserver(()=>{
  if(!current?.svg.isConnected)return
  positionTree(current)
  alignWires()
})
const center=el=>{
  const b=el.getBoundingClientRect()
  return [b.left+b.width/2,b.top+b.height/2]
}
const within=(y,min,max)=>Math.max(min,Math.min(max,y))
// Relay's original fan has level tangents at both ports. The two controls
// stay inside the span so the curve never doubles back as its row scrolls.
export const branchCurve=(x,y,a,b,folded=false)=>{
  const dx=a-x,dy=b-y,start='M'+x+' '+y
  if(folded){
    // The last column folds down. Keep the curve in the gutter when
    // repeated indentations reach their cap and both ports share an x.
    const pad=Math.min(15,Math.abs(dy)*.17)
    return start+' C'+(x-pad)+' '+y+' '+(Math.min(x,a)-pad)+' '+b+' '+a+' '+b
  }
  const d=dx*.53
  return start+' C'+(x+d)+' '+y+' '+(a-d*.75)+' '+b+' '+a+' '+b
}
// Keyboard navigation can take over a stationary pointer. Leaving a hovered
// card restores focus feedback without extinguishing their shared ancestors.
function trackRoute(svg){
  let hovered,focused
  const active=new Set()
  const mark=(n,on)=>{
    n.edge?.classList.toggle('lit',on)
    n.glow?.classList.toggle('tracing',on)
    n.el?.classList.toggle('linked',on)
  }
  function choose(node){
    const next=new Set()
    for(let n=node;n;n=n.parent)next.add(n)
    for(const n of active)if(!next.has(n)){mark(n,false);active.delete(n)}
    for(const n of next)if(!active.has(n)){mark(n,true);active.add(n)}
    svg.classList.toggle('routing',!!node)
  }
  return {
    watch(n){
      if(active.has(n))mark(n,true)
      n.el.onpointerenter=e=>{if(e.pointerType!=='touch')choose(hovered=n)}
      n.el.onpointerleave=()=>{hovered=null;choose(focused)}
      n.el.onfocus=()=>choose(focused=n)
      n.el.onblur=()=>{focused=null;choose(hovered)}
    },
    retire(n){
      if(hovered===n){hovered=null;choose(focused)}
    }
  }
}

let current
export function connectTree(records,format){
  resize.disconnect()
  current=null
  if(!records?.length)return
  const svg=document.querySelector('#wires')
  const source=document.querySelector('.project.on .socket')
  if(!svg||!source)return
  const scroller=document.querySelector('.treeScroll')
  const tree=scroller.querySelector('.tree'),rows=forest(records)
  const instant=document.activeElement?.id==='query'
  svg.closest('.connection').classList.toggle('filtering',instant)
  current={svg,tree,rows,scroller,source,rail:source.closest('.projectlist'),format,
    virtual:rows.length>96,live:new Set(),route:trackRoute(svg),depth:rows.reduce((d,n)=>Math.max(n.level,d),0)}
  positionTree(current)
  resize.observe(scroller)
  alignWires()
  current.started=true
  if(!instant&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
    const start=performance.now()
    const follow=t=>{
      if(svg!==current?.svg||!svg.isConnected)return
      alignWires()
      if(t-start<490)requestAnimationFrame(follow)
    }
    requestAnimationFrame(follow)
  }
}

function keydown(g,n,e){
  if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey)return
  const {rows,pitch,scroller}=g
  const dest={ArrowUp:rows[n.index-1],ArrowDown:rows[n.index+1],ArrowLeft:n.parent,ArrowRight:n.children[0],Home:rows[0],End:rows.at(-1)}[e.key]
  if(!dest)return
  e.preventDefault()
  const y=dest.slot*pitch
  if(y<scroller.scrollTop||y+pitch>scroller.scrollTop+g.height){
    scroller.scrollTop=y-(g.height-pitch)/2
    alignWires()
  }
  dest.el?.focus({preventScroll:true})
  dest.el?.scrollIntoView({block:'nearest',inline:'nearest'})
}

function firstRow(items,y){
  let low=0,high=items.length
  while(low<high){
    const mid=(low+high)>>1
    if(items[mid].slot<y)low=mid+1
    else high=mid
  }
  return low
}

// Keep one continuous scroll surface for the whole project. Large histories
// only mount neighboring levels. Their data, order and parents stay intact.
function mount(g,top,bottom){
  const {tree,svg,live,route,virtual,ordered,pitch,started}=g
  const first=virtual?firstRow(ordered,Math.floor(top/pitch)-4):0
  const last=virtual?firstRow(ordered,Math.ceil(bottom/pitch)+4):ordered.length
  if(g.first===first&&g.last===last)return
  g.first=first;g.last=last
  const needed=new Set(ordered.slice(first,last))
  for(const n of live){
    if(needed.has(n)||n.el===document.activeElement)continue
    route.retire(n)
    n.el.remove();n.edge.remove();n.glow?.remove()
    n.el=n.edge=n.glow=n.start=n.end=null
    n.d=''
    live.delete(n)
  }
  const add=[...needed].filter(n=>!n.el)
  if(!add.length)return
  add.sort((a,b)=>a.index-b.index)
  const template=document.createElement('template')
  template.innerHTML=add.map(g.format).join('')
  const nodes=[...template.content.children]
  const fragment=document.createDocumentFragment()
  const path=(cls,delay)=>{
    const el=document.createElementNS(svg.namespaceURI,'path')
    el.setAttribute('pathLength','1')
    el.setAttribute('class',cls+(started?' arrived':''))
    el.style.setProperty('--wait',delay+'ms')
    fragment.append(el)
    return el
  }
  for(const [idx,n] of add.entries()){
    const el=n.el=nodes[idx]
    const delay=Math.min(550,Math.min(idx,8)*18+n.level*203)
    el.style.setProperty('--arrive',(delay+122)+'ms')
    if(started)el.classList.add('arrived')
    n.start=el.querySelector('.port')
    n.end=el.querySelector('.out')
    n.edge=path('edge',delay)
    n.glow=virtual||idx<36?path('flow',delay):null
    n.glow?.style.setProperty('--relay',Math.min(135,n.level*46)+'ms')
    el.onkeydown=e=>keydown(g,n,e)
    live.add(n)
    locate(n)
    route.watch(n)
  }
  svg.append(fragment)
  if(!started)tree.append(template.content)
  else{
    // Insert in keyboard order without detaching the focused button.
    let anchor=null
    for(const n of [...live].sort((a,b)=>b.index-a.index)){
      if(n.el.parentNode!==tree)tree.insertBefore(n.el,anchor)
      anchor=n.el
    }
  }
}

export function alignWires(){
  if(!current)return
  const {svg,live,source,rail,scroller,pitch}=current
  if(!svg.isConnected){resize.disconnect();current=null;return}
  const top=scroller.scrollTop,bottom=top+scroller.clientHeight
  mount(current,top,bottom)
  const box=svg.getBoundingClientRect(),view=scroller.getBoundingClientRect(),left=rail.getBoundingClientRect()
  if(!box.width)return
  const [sx,sy]=center(source)
  const vertical=innerWidth<800
  const ox=vertical?view.left+8:sx,oy=vertical?view.top:within(sy,left.top+6,left.bottom-6)
  for(const n of live){
    const y=(n.slot+.5)*pitch
    n.visible=y>=top&&y<=bottom
    n.pos=n.visible?center(n.start):null
    n.tail=null
  }
  for(const n of live)if(n.visible&&!n.folded&&n.parent?.visible)n.parent.tail??=center(n.parent.end)
  for(const n of live){
    if(!n.visible){
      if(n.d){n.edge.removeAttribute('d');n.glow?.removeAttribute('d');n.d=''}
      continue
    }
    const [a,b]=n.pos
    // Continue an offscreen branch through the top/bottom margin. Avoid
    // projecting an endpoint that might be thousands of rows behind the eye.
    const parent=n.parent
    const [x,y]=!parent?[ox,oy]:parent.visible?(n.folded?parent.pos:parent.tail)
      :[a-(n.folded?14:36),parent.slot<n.slot?view.top+3:view.bottom-3]
    const d=branchCurve((parent?Math.max(x,view.left):x)-box.left,
      (parent?within(y,view.top+3,view.bottom-3):y)-box.top,a-box.left,b-box.top,n.folded)
    if(n.d!==d){
      n.edge.setAttribute('d',d)
      n.glow?.setAttribute('d',d)
      n.d=d
    }
  }
}
document.addEventListener('scroll',alignWires,true)
window.addEventListener('resize',alignWires)
