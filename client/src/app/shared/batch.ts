import { MotorPartido, Ancla, Rol } from './motor-partido';
function rng(s:number){return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296}}
declare const process: any;
type F=[Rol,number,number][];
const F433:F=[['POR',.03,.5],['DEF',.2,.12],['DEF',.2,.37],['DEF',.2,.63],['DEF',.2,.88],['CEN',.35,.25],['CEN',.35,.5],['CEN',.35,.75],['DEL',.5,.2],['DEL',.52,.5],['DEL',.5,.8]];
const F442:F=[['POR',.03,.5],['DEF',.2,.12],['DEF',.2,.37],['DEF',.2,.63],['DEF',.2,.88],['CEN',.35,.12],['CEN',.35,.37],['CEN',.35,.63],['CEN',.35,.88],['DEL',.5,.35],['DEL',.5,.65]];
function equipo(form:F,R:number,r:()=>number):Ancla[]{
  const n=()=>Math.max(25,Math.min(99,R+(r()-0.5)*14));
  return form.map(([rol,u,v])=>({rol,u,v,ata:rol==='DEL'?n()+5:rol==='CEN'?n():n()-15,pas:n(),def:rol==='DEF'?n()+5:rol==='CEN'?n():n()-15,vel:n(),por:rol==='POR'?n():50}));
}
const DUR=+(process.env.DUR||270), DT=1/30;
function partido(Ra:number,Rb:number,seed:number){
  const r=rng(seed*7919+1);
  const m=new MotorPartido(equipo(F433,Ra,r),equipo(F442,Rb,r),r); m.autonomo=true;
  let oob=0, maxBalon=0, pb={x:0,y:0};
  while(m.t<DUR){ m.step(DT);
    for(const j of m.jugadores) if(j.x<0||j.x>1050||j.y<0||j.y>680) oob++;
    if(m.balon.estado==='conducido'||m.balon.estado==='vuelo'){const d=Math.hypot(m.balon.x-pb.x,m.balon.y-pb.y); if(d>maxBalon&&m.balon.estado==='vuelo'&&!m.balon.tiro)maxBalon=d;} pb={x:m.balon.x,y:m.balon.y};
  }
  return {g:m.marcador,t:m.stats.tiros,ap:m.stats.alPuerta,pos:m.stats.posesionTiempo,pases:m.stats.pases,oob,maxBalon};
}
function escenario(nombre:string,Ra:number,Rb:number,N:number){
  let v=0,e=0,d=0,ga=0,gb=0,ta=0,tb=0,pa=0,pb=0,oob=0,max=0,pos=0,m0=0,m1=0,m5=0;const dist:Record<number,number>={};
  for(let i=0;i<N;i++){const x=partido(Ra,Rb,i+1);
    ga+=x.g[0];gb+=x.g[1];ta+=x.t[0];tb+=x.t[1];pa+=x.ap[0];pb+=x.ap[1];oob+=x.oob;pos+=x.pos[0]/(x.pos[0]+x.pos[1]);
    if(x.g[0]>x.g[1])v++;else if(x.g[0]===x.g[1])e++;else d++;
    const tg=x.g[0]+x.g[1];dist[tg]=(dist[tg]||0)+1; if(tg===0)m0++; if(tg>=6)m5++;
  }
  const f=(n:number)=>(n/N).toFixed(2);
  console.log(`${nombre.padEnd(16)} N=${N} V/E/D ${(100*v/N).toFixed(0)}/${(100*e/N).toFixed(0)}/${(100*d/N).toFixed(0)}% goles ${f(ga)}-${f(gb)} tiros ${f(ta)}-${f(tb)} aPuerta ${f(pa)}-${f(pb)} posesion ${(100*pos/N).toFixed(0)}% 0-0:${(100*m0/N).toFixed(0)}% 6+goles:${(100*m5/N).toFixed(0)}% oob=${oob} maxPaseBalon=${max.toFixed(0)}`);
}
const N=+(process.env.N||40);
escenario('igual 70-70',70,70,N);
escenario('fuerte 85-60',85,60,N);
escenario('debil 55-80',55,80,N);