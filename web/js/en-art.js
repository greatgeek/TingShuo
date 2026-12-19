'use strict';
// Original scene artwork. Size is fixed so each episode and page shares a stable composition.
function drawScene(canvas,id,t,speaker,page){
 const ctx=canvas.getContext('2d');
 const ink='#212b40',cream='#fff3cf',red='#da584a',jade='#177e78',gold='#f1ab46';
 const rect=(x,y,w,h,c,r=0)=>{ctx.fillStyle=c;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill()};
 const dot=(x,y,r,c)=>{ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()};
 const txt=(x,y,size,text,c)=>{ctx.fillStyle=c;ctx.font='bold '+size+'px Arial';ctx.textAlign='center';ctx.fillText(text,x,y)};
 const line=(x,y,X,Y,c,w)=>{ctx.strokeStyle=c;ctx.lineWidth=w;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.stroke()};
 const night=id==='plans',station=id==='link';
 const grad=ctx.createLinearGradient(0,0,0,360);
 grad.addColorStop(0,night?'#29344e':station?'#8ac5cd':'#ffd18a');
 grad.addColorStop(1,night?'#d67169':cream);
 rect(0,0,640,360,grad);
 dot(516,65,32,cream);
 if(night)for(let i=0;i<36;i++)dot(i*53%640,i*13%115,1.3,cream);
 for(let i=0;i<16;i++){
  const h=75+(i*37%80);
  rect(i*47,257-h,45,h,night?'#394862':'#79a6a0',3);
  for(let j=0;j<3;j++)rect(i*47+8,272-h+17*j,17,7,night?gold:cream,1);
 }
 rect(0,247,640,113,station?'#657780':'#805852');
 if(station){
   const dx=((t*64+page*100)%760);
   for(let i=-1;i<2;i++){
     const x=dx+760*i;
     rect(x,114,748,136,cream,18);rect(x,208,748,16,red);
     for(let j=0;j<9;j++)rect(x+20+j*80,133,57,56,'#34586b',8);
   }
   rect(0,245,640,12,gold);
   line(200,0,200,45,ink,6);line(440,0,440,45,ink,6);
   rect(155,36,330,62,ink,10);txt(320,76,26,'←  OAK STREET   02',cream);
 }else{
   rect(92,48,456,204,night?'#822f40':jade,6);
   rect(105,102,430,142,ink,4);
   for(let i=0;i<4;i++)rect(120+i*102,124,94,120,night?'#d15d4a':'#97ccc2',3);
   if(night){
    rect(110,33,420,70,gold,14);rect(117,39,406,58,cream,12);
    txt(320,80,36,'STAR   CINEMA',ink);
    for(let i=0;i<19;i++)dot(122+i*22,35,4,Math.floor(t*3+i)%2?red:cream);
    rect(236,142,168,52,ink,4);txt(320,176,23,'SAT    9:00',cream);
   }else{
    txt(320,83,29,'CORNER STORE',cream);
    for(let i=0;i<12;i++)rect(80+40*i,93,40,46,i%2?cream:red,[0,0,15,15]);
    for(let i=0;i<11;i++)dot(154+i*32,205+6*Math.sin(i*4),17,i%2?gold:red);
    rect(130,211,372,34,'#b16b45',3);
   }
 }
 function actor(x,side){
   const speaking=side===speaker;
   const skin=side?'#c47e56':'#ffbd91',hair=side?ink:'#572e36';
   ctx.save();ctx.translate(x,193+Math.sin(t*3+side)*2);ctx.scale(side?-1:1,1);
   if(!side)rect(-68,-48,122,160,hair,55);
   rect(-70,62,146,155,side?jade:red,48);
   rect(-16,40,42,51,skin,18);
   ctx.save();ctx.rotate(.035*Math.sin(t*5+side));
   dot(3,1,61,skin);dot(-51,10,15,skin);
   rect(-58,-67,118,55,hair,26);dot(-47,-20,21,hair);
   if(side){rect(-69,-66,136,38,gold,22);rect(-26,-41,115,15,gold,7)}
   else{dot(-43,-61,29,hair);dot(-32,-68,10,red)}
   for(const xx of [4,41]){
    if((t+side*1.1)%3.3<.14)line(xx-3,7,xx+4,7,hair,3);
    else{dot(xx,6,5,hair);dot(xx+1,4,1.5,cream)}
   }
   dot(-12,24,7,side?'#ba6052':'#f08e76');
   if(speaking)dot(26,32,4+Math.abs(Math.sin(t*11))*6,hair);
   else line(21,32,32,30,hair,3);
   ctx.restore();
   const handY=78+(speaking?Math.sin(t*5)*8:28);
   line(43,126,74,handY,skin,22);dot(75,handY,13,skin);
   rect(61,handY-45,26,52,ink,6);dot(69,handY-37,3,cream);
   if(side)ctx.scale(-1,1);
   txt(0,124,18,side?'BEN':'MIA',cream);
   ctx.restore();
 }
 actor(137,0);actor(503,1);
 if(speaker>=0)for(let i=0;i<5;i++){
   const h=5+Math.abs(Math.sin(i+t*6))*20;
   rect(293+i*12,296-h/2,7,h,cream,4);
 }
}