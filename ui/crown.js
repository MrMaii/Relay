import * as T from './engine.js'
import {curve} from './sequence.js'

// A smoked print lies under the actual three cuts of the Relay mark. Each
// surface refracts that print in the shared optical pass. No extra lens.
export function underlay(parent,paths,texture,graphic){
  const carrier=new T.Group()
  parent.add(carrier)
  const faces=paths.map((path,index)=>{
    const map=texture(1200,1200,(c,w,h)=>{
      c.translate(w/2,h/2);c.scale(470,-470)
      c.beginPath()
      for(const [i,[x,y]] of path.entries())i?c.lineTo(x,y):c.moveTo(x,y)
      c.closePath()
      c.fillStyle=index===2?'#ffe008':'#101521'
      c.fill()
      c.clip()
      c.lineWidth=index===2?.103:.178;c.strokeStyle='#ffffff'
      c.globalCompositeOperation='destination-out';c.stroke()
      c.globalCompositeOperation='source-atop'
      c.rotate(-.821)
      c.fillStyle=index===2?'#fff547':'#243043'
      c.fillRect(-2,-2,4,1.79)
      c.fillStyle=index===2?'#3b3017':'#a4b7d6'
      c.fillRect(.075,-2,.014,4)
      c.fillStyle='#ffffffb0'
      c.fillRect(.09,-2,.006,4)
      for(let j=0;j<31;j++)c.fillRect(.125+.011*j,-2,.0016,4)
    })
    const face=graphic(carrier,2.553,2.553,0,0,-.126,map)
    face.renderOrder=-1
    return face
  })
  return (q,badge,parts)=>{
    const {seconds:s}=q
    const alpha=curve(1.015,1.312,s)*(1-curve(1.866,2.146,s))
    carrier.visible=alpha>.001
    if(!carrier.visible)return
    carrier.position.copy(badge.position)
    carrier.quaternion.copy(badge.quaternion)
    carrier.scale.copy(badge.scale)
    faces.forEach((face,i)=>{
      const part=parts[i]
      face.position.copy(part.position)
      face.position.z-=.126
      face.material.opacity=alpha*(i===1?.8:.93)
    })
  }
}
