import {index} from './startup.js'
import {curve,lerp} from './sequence.js'

const $=s=>document.querySelector(s)
const root=$('#intro'),panel=$('.instrument')
const stage=$('#reelTitle'),bar=$('#startGauge'),value=$('#bootValue')
const titles=['汇聚','校准方向','构建数据','信号稳定','接入中枢']
const scenes=['GATHER','ALIGN','COMPILE','STABILIZE','HOME']
const set=(el,v)=>{if(el.textContent!==v)el.textContent=v}
let replay=false,shown=0
export function resetMeter(again){
  replay=again
  $('.skipFilm').style.opacity=1
  shown=again?0:index.value*.25
  set(value,String(Math.floor(shown*100)))
  bar.setAttribute('aria-valuenow',Math.floor(shown*100))
  root.classList.remove('ready')
  root.removeAttribute('data-shot')
  panel.style.opacity='1'
  set($('#meterName'),again?'开场重播':'正在加载')
}
export function meter(q,dt,account){
  const {t,chapter}=q
  if(root.dataset.shot!==String(chapter)){
    root.dataset.shot=chapter
    set(stage,titles[chapter])
    set($('#reelCount'),String(chapter+1).padStart(2,'0')+'   /   '+String(scenes.length).padStart(2,'0'))
    set($('#shotCode'),scenes[chapter])
    for(const a of [stage,$('#shotCode')])a.animate([{opacity:0,translate:'0 5px',clipPath:'inset(0 95% 0 0)'},{opacity:1,translate:'0 0',clipPath:'inset(0)'}],{duration:156,easing:'cubic-bezier(.21,.78,.18,1)'})
  }
  const opacity=chapter===4?0:1
  $('.skipFilm').style.opacity=opacity
  panel.style.opacity=opacity
  set($('#intro em'),account?account.kind.toUpperCase()+'   /   '+account.number:'LOCAL')
  set($('#indexState'),index.label)
  $('#indexState').classList.toggle('indexed',index.value===1)
  // Startup can advance between the two shader preflight draws. Preserve
  // any index milestone already painted by startup.js during that interval.
  if(!replay&&!root.classList.contains('ready'))shown=Math.max(shown,index.value*.25)
  const target=replay?q.built:.25*index.value+.75*q.built
  shown=Math.max(shown,lerp(shown,target,1-Math.exp(-dt/110)))
  if(target>=.994&&t>=4.855)shown=1
  const percent=Math.min(shown===1?100:99,Math.floor(shown*100))
  const label=percent+'% · '+index.label+' · '+titles[chapter]
  if(bar.getAttribute('aria-valuetext')!==label){
    set(value,String(percent))
    bar.setAttribute('aria-valuenow',percent)
    bar.setAttribute('aria-valuetext',label)
  }
  set($('#meterName'),replay?'开场重播':shown===1?'已完成':'正在加载')
  ribbon(q.t,shown)
  return {fraction:shown,opacity}
}

// A travelling bundle of pen strokes unites at the measured progress point.
const thread=$('#thread'),ctx=thread.getContext('2d')
// The percentage text and reveal masks are changing on this same frame.
// A synchronous layout read here used to stall the entire graphics pass.
let ribbonSize=null
new ResizeObserver(([{contentRect:r}])=>{
  if(r.width&&r.height)ribbonSize={w:Math.round(r.width),h:Math.round(r.height)}
}).observe(thread)
function ribbon(t,u){
  ribbonSize??={w:thread.clientWidth,h:thread.clientHeight}
  const {w,h}=ribbonSize,d=Math.min(2,devicePixelRatio+.5)
  if(thread.width!==Math.round(w*d)||thread.height!==Math.round(h*d)){
    thread.width=Math.round(w*d);thread.height=Math.round(h*d)
  }
  const x=8+(w-16)*u,y=Math.round(h*.6)
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h)
  function rect(x,y,w,h,col){ctx.fillStyle=col;ctx.fillRect(x,y,w,h)}
  rect(8,y,w-16,.8,'#33466463')
  // Registration mask. The two strands of the split beam converge at the
  // current index, then snap into a calibrated solid line behind it.
  const tail=Math.min(191,x-8)
  rect(8,y-1,x-8,1.6,'#152133')
  ctx.save()
  ctx.beginPath();ctx.rect(8,0,w-16,h);ctx.clip()
  for(let lane=-1;lane<=1;lane+=2){
    ctx.beginPath()
    ctx.strokeStyle=lane===1?'#204fff9b':'#d5961fbc'
    ctx.lineWidth=1
    for(let i=0;i<=64;i++){
      const k=i/64,dx=k*tail
      const offset=Math.sin(k*Math.PI)*Math.sin(k*5.29-t*4.12)*lane*(1-curve(3.85,4.89,t))
      ctx.lineTo(x-dx,y+offset*4.21)
    }
    ctx.stroke()
  }
  for(let i=0;i<=6;i++){
    const a=8+(w-16)*[0,.12,.304,.591,.86,.94,1][i]
    rect(a-.75,y-5,1.5,6,a<=x?'#101827':'#9299a7')
  }
  ctx.restore()
  const n=w<740?40:100
  for(let j=0;j<=n;j++){
    const u=8+(w-16)*j/n
    rect(u,y+4,1,j%10===0?7:j%5===0?5:2,u<=x?'#203349ab':'#14233444')
  }
  const beam=ctx.createLinearGradient(x-88,y,x,y)
  for(const [k,c] of [[0,'#8a6aff00'],[.42,'#738cff99'],[.76,'#66ebff'],[.93,'#ffffff'],[1,'#ffe547']])beam.addColorStop(k,c)
  rect(Math.max(8,x-88),y-1.5,Math.min(x-8,88),3,beam)
  rect(x-.7,y-11,1.4,19,'#121e2c')
  ctx.translate(x,y-9);ctx.transform(1,0,-.4,1,0,0)
  rect(-5,-4,10,6,'#ffc900')
  rect(-5,-4,3,6,'#192333')
}
