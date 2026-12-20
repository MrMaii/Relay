import {bend} from './refraction.js'
import * as T from './engine.js'

// The absorption path is specified independently of the extrusion so the
// thinner cuts read as optical glass even at launcher size.
export function crystal(tint=0xc4e3ff,thickness=.16,density=.7,opacity=.78,role=''){
  const m=new T.MeshPhysicalMaterial({
    color:tint,roughness:.075,metalness:0,transmission:0,ior:1.51,
    thickness,dispersion:5.6,attenuationColor:tint,attenuationDistance:density,
    transparent:true,opacity:role?opacity:opacity*.45,envMapIntensity:.74,depthWrite:true
  })
  m.userData.role=role
  m.onBeforeCompile=s=>spectral(s,role)
  m.customProgramCacheKey=()=>'relay-silica'+(role==='codex'?'claude':role)
  return m
}
export function spectral(s,role=''){
  s.vertexShader='varying vec3 vCut; varying vec3 vStone;\n'+s.vertexShader.replace('#include <project_vertex>',`
    vCut=objectNormal;vStone=position;
    #include <project_vertex>
  `)
  s.fragmentShader='varying vec3 vCut; varying vec3 vStone;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
    vec3 ray=normalize(vViewPosition);
    float incidence=clamp(dot(normal,ray),0.,1.);
    vec3 R=reflect(-ray,normal);
    float rim=1.-smoothstep(.83,.999,abs(normalize(vCut).z));
    float phase=dot(vStone.xy,vec2(.397,.26))+dot(R,vec3(.27,.52,-.23));
    float slant=dot(R,normalize(vec3(.54,.39,-.46)));
    vec3 edgeSpectrum=.5+.5*cos(phase*3.12+slant*1.83+vec3(0.,2.095,4.189));
    float facet=.5+.5*cos(slant*6.94+phase*2.2);
    float grating=pow(max(0.,cos(slant*9.3+phase*1.4)),12.);
    vec3 lens=mix(vec3(.041,.089,.232),vec3(.46,.566,.746),pow(facet,1.8));
    lens+=pow(edgeSpectrum,vec3(2.4))*(.01+grating*.16+.03*facet);
    lens+=vec3(.697,.75,.81)*pow(facet,6.);
    outgoingLight=mix(outgoingLight,lens,.958*rim);
    float band=dot(vStone.xy,vec2(.43,.22))+.52*R.x-.27*R.y;
    float soft=exp(-abs(band-.24)*8.)+.39*exp(-abs(band+.78)*13.);
    float window=smoothstep(.36,.362,band)*(1.-smoothstep(.364,.63,band));
    outgoingLight+=vec3(.088,.095,.113)*(soft+.57*window)*(1.-rim);
    // Refraction through a second, inset bevel refracts the light boxes on
    // the opposite side. All coordinates remain in local plate space.
    #ifdef ENAMEL
      vec3 uncoated=outgoingLight;
      vec2 p=vStone.xy;
      vec2 b=vec2(1.299,1.967)-abs(p);
      float width=min(b.x,b.y);
      width=min(width,(3.035-abs(p.x+p.y))*.7071);
      width=min(width,(3.206-abs(p.x-p.y))*.7071);
      float d=max(width,0.);
      float edge=exp(-d*24.);
      float stroke=1.-smoothstep(.001,.006,abs(width-.059));
      float highlight=1.-smoothstep(.002,.009,abs(width-.036));
      float caustic=.5+.5*sin(51.*d+4.*phase+8.*R.x);
      vec3 refractEdge=.018+.41*vec3(.46,.63,.71)*caustic+edgeSpectrum*edgeSpectrum*.5*caustic;
      outgoingLight=mix(outgoingLight,refractEdge,.78*edge);
      outgoingLight*=1.-stroke*.51;
      outgoingLight+=highlight*(.13+.43*caustic);
      diffuseColor.a=mix(diffuseColor.a,.97,max(edge,stroke)*uPressure);
      outgoingLight=mix(uncoated,outgoingLight,uPressure);
    #endif
    vec3 splitRGB=band+vec3(.039,0.,-.033);
    vec3 fire=exp(-pow(abs(splitRGB-.12)*32.,vec3(2.)));
    float fres=1.-incidence;
    outgoingLight+=fire*(.043+.093*fres)*smoothstep(.19,.79,abs(phase));
    float box=smoothstep(-.35,-.349,band)*(1.-smoothstep(-.348,-.16,band));
    float blade=exp(-abs(band+.342)/max(.006,fwidth(band)));
    outgoingLight=outgoingLight*(1.-box*.27)+blade*vec3(.11,.19,.19);
    diffuseColor.a=mix(diffuseColor.a,.824,rim);
    #include <opaque_fragment>
  `)
  bend(s,role)
}
