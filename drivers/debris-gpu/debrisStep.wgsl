struct DebrisStep{gravity:vec3f,dt:f32,count:f32,bounceFrom:f32,slop:f32,sinHalf:f32,shift:vec3f,cosHalf:f32,eye:vec3f,range:f32,facing:vec3f,pad:f32,}
struct DebrisBody{position:vec4f,rotation:vec4f,linear:vec4f,angular:vec4f,half:vec4f,inertia:vec4f,matter:vec4f,at:vec4f,facing:vec4f,previousPosition:vec4f,previousRotation:vec4f,}
struct StaticNode{low:vec3f,a:u32,high:vec3f,b:u32,}
struct StaticTriangle{a:vec4f,b:vec4f,c:vec4f,}
struct StaticBody{at:vec3f,nodes:u32,triangles:u32,}

const NONE=0xffffffffu;
var<private> stack:array<u32,64>;
var<private> held:u32=0u;
// The nodes of the stack under this one are of the world's tree.
var<private> base:u32=0u;
var<private> low:vec3f=vec3f(0.0);
var<private> high:vec3f=vec3f(0.0);
// The body whose triangles are walked, and the bodies and the triangles left of the leaf at hand.
var<private> walked:StaticBody=StaticBody(vec3f(0.0),0u,0u);
var<private> bodyAt:u32=0u;
var<private> bodyEnd:u32=0u;
var<private> triangleAt:u32=0u;
var<private> triangleEnd:u32=0u;

fn startWalk(least:vec3f,most:vec3f){
 low=least;high=most;
 stack[0]=0u;held=1u;base=1u;
 bodyAt=0u;bodyEnd=0u;triangleAt=0u;triangleEnd=0u;
}

// The next triangle whose leaf the box meets, its body in `walked`; NONE past the last.
fn nextTriangle()->u32{
 while(triangleAt<triangleEnd||bodyAt<bodyEnd||held>0u){
  if(triangleAt<triangleEnd){triangleAt++;return triangleAt-1u;}
  let inBody=held>base;
  if(!inBody&&bodyAt<bodyEnd){
   walked=staticBodies[bodyAt];bodyAt++;
   base=held;stack[held]=0u;held++;
   continue;
  }
  held--;
  var node:StaticNode;var at=vec3f(0.0);
  if(inBody){node=staticNodes[walked.nodes+stack[held]];at=walked.at;}
  else{node=worldNodes[stack[held]];}
  if(all(node.low<=high-at)&&all(node.high>=low-at)){
   if((node.b&2147483648u)==0u){stack[held]=node.a;stack[held+1u]=node.b;held+=2u;}
   else{
    let count=node.b&2147483647u;
    if(inBody){triangleAt=walked.triangles+node.a;triangleEnd=triangleAt+count;}
    else{bodyAt=node.a;bodyEnd=node.a+count;}
   }
  }
  if(!inBody){base=held;}
 }
 return NONE;
}
fn rotateByQuaternion(q:vec4f,v:vec3f)->vec3f{
 let t=2.0*cross(q.xyz,v);
 return v+q.w*t+cross(q.xyz,t);
}

const AHEAD=0.02;
struct DebrisContact{arm:vec3f,depth:f32,normal:vec3f,friction:f32,bounce:f32,push:f32,slide:vec3f,}
var<private> contacts:array<DebrisContact,16>;
var<private> touching:u32=0u;
// The body's centre from the middle of the static body being met, as the triangles are.
var<private> centre:vec3f=vec3f(0.0);

fn unturn(q:vec4f,v:vec3f)->vec3f{return rotateByQuaternion(vec4f(-q.xyz,q.w),v);}

// Keeps a point: one already there with the same normal is kept once, at its deepest; past the last
// place it takes the shallowest one's when it is deeper. It is held from the body's centre: the points
// of two static bodies, each from its own middle, then compare, and lose nothing far from the origin.
fn keep(point:vec3f,normal:vec3f,depth:f32,matter:vec2f){
 let arm=point-centre;
 var at=touching;
 for(var k=0u;k<touching;k++){
  let there=contacts[k].arm-arm;
  if(dot(there,there)<1e-6&&dot(contacts[k].normal,normal)>0.999){
   if(contacts[k].depth>=depth){return;}
   at=k;break;
  }
 }
 if(at==16u){
  at=0u;
  for(var k=1u;k<16u;k++){if(contacts[k].depth<contacts[at].depth){at=k;}}
  if(contacts[at].depth>=depth){return;}
 }else if(at==touching){touching++;}
 contacts[at]=DebrisContact(arm,depth,normal,matter.x,matter.y,0.0,vec3f(0.0));
}

fn cornerOf(t:StaticTriangle,k:u32)->vec3f{
 if(k==0u){return t.a.xyz;}
 if(k==1u){return t.b.xyz;}
 return t.c.xyz;
}
fn edgeActive(t:StaticTriangle,k:u32)->bool{return ((u32(t.c.w)>>k)&1u)!=0u;}

// The face point `p` lies over, seen along the normal: 3 inside, else the edge it is the farthest past.
fn overFace(t:StaticTriangle,n:vec3f,p:vec3f)->u32{
 var worst=0.0;var edge=3u;
 let far=max(abs(p.x),max(abs(p.y),abs(p.z)));
 for(var k=0u;k<3u;k++){
  let start=cornerOf(t,k);let side=normalize(cornerOf(t,(k+1u)%3u)-start);
  // What 32 bits round at this place and along this edge: two faces sharing it leave no crack.
  let past=dot(cross(n,side),p-start)+1e-4+1e-6*(far+length(p-start));
  if(past<worst){worst=past;edge=k;}
 }
 return edge;
}

fn onSegment(a:vec3f,b:vec3f,p:vec3f)->vec3f{
 let along=b-a;
 return a+along*clamp(dot(p-a,along)/dot(along,along),0.0,1.0);
}

// The point of the triangle's edges nearest `c`, its edge in `w`: of two edges that meet there, the
// active one.
fn nearestEdge(t:StaticTriangle,c:vec3f)->vec4f{
 var near=vec4f(0.0);var best=1e30;
 for(var k=0u;k<3u;k++){
  let q=onSegment(cornerOf(t,k),cornerOf(t,(k+1u)%3u),c);
  let d=dot(c-q,c-q);
  if(d<best*0.9999||(d<best*1.0001&&edgeActive(t,k))){best=min(best,d);near=vec4f(q,f32(k));}
 }
 return near;
}

// A ball at `c` against a triangle. Past an edge, the nearest point of the three edges: its way out is
// the face's where that edge is inside a surface, so a ball rolling over it feels no step, and one
// between the two faces of a fold is borne by both. The point is the ball's own, under the centre along
// that way: one beside it would set the ball spinning, and one on the face, nearer the centre of a ball
// that sank as it landed, would have the friction stop the ball where it should set it rolling.
fn ballTouch(t:StaticTriangle,n:vec3f,c:vec3f,radius:f32,matter:vec2f){
 let height=dot(n,c-t.a.xyz);
 if(height<0.0||height>radius+AHEAD){return;}
 if(overFace(t,n,c)==3u){keep(c-n*radius,n,radius-height,matter);return;}
 let near=nearestEdge(t,c);
 let gap=length(c-near.xyz);
 if(gap>radius+AHEAD){return;}
 var way=n;
 if(gap>1e-6&&edgeActive(t,u32(near.w))){way=(c-near.xyz)/gap;}
 keep(c-way*radius,way,radius-gap,matter);
}

// The point of a capsule's axis nearest an edge of the triangle.
fn nearestOnAxis(a:vec3f,b:vec3f,p:vec3f,q:vec3f)->vec3f{
 let u=b-a;let v=q-p;let w=a-p;
 let uu=dot(u,u);let uv=dot(u,v);let vv=dot(v,v);let uw=dot(u,w);let vw=dot(v,w);
 let across=uu*vv-uv*uv;
 if(across<1e-9*uu*vv){return 0.5*(a+b);}
 let s=clamp((uv*vw-vv*uw)/across,0.0,1.0);
 return onSegment(a,b,onSegment(p,q,a+u*s));
}

// A capsule against a triangle: its two ends, the points of its axis nearest the edges, and, where the
// axis runs through the face, the end behind it, as deep as it is.
fn capsuleTouch(t:StaticTriangle,n:vec3f,x:vec3f,q:vec4f,size:vec3f,matter:vec2f){
 let axis=rotateByQuaternion(q,vec3f(0.0,size.x,0.0));
 let height=dot(n,x-t.a.xyz);let rise=dot(n,axis);
 let lowest=height-abs(rise);
 if(height<0.0||lowest>size.y+AHEAD){return;}
 let before=touching;
 if(lowest<0.0&&overFace(t,n,x-axis*(height/rise))==3u){
  keep(x-axis*sign(rise)-n*size.y,n,size.y-lowest,matter);
 }
 ballTouch(t,n,x-axis,size.y,matter);
 ballTouch(t,n,x+axis,size.y,matter);
 for(var k=0u;k<3u;k++){
  let p=nearestOnAxis(x-axis,x+axis,cornerOf(t,k),cornerOf(t,(k+1u)%3u));
  if(dot(p-x,p-x)<0.999*dot(axis,axis)){ballTouch(t,n,p,size.y,matter);}
 }
 if(touching==before){ballTouch(t,n,x,size.y,matter);}
}

// How far the box reaches past the triangle along the unit axis `d`: negative, they overlap by that.
// In `w`, and the axis turned from the triangle to the box.
fn apart(d:vec3f,size:vec3f,a:vec3f,b:vec3f,c:vec3f)->vec4f{
 let reach=dot(abs(d),size);
 let pa=dot(d,a);let pb=dot(d,b);let pc=dot(d,c);
 let low=min(pa,min(pb,pc))-reach;let high=-reach-max(pa,max(pb,pc));
 if(low>high){return vec4f(-d,low);}
 return vec4f(d,high);
}

// How far the box moves along `n` before point `p`, in its frame, leaves it: under 0, `p` is out.
// A side `n` runs along to within six degrees is no way out: a point near it would lose its depth.
fn depthIn(p:vec3f,n:vec3f,size:vec3f)->f32{
 var depth=1e30;
 for(var k=0u;k<3u;k++){
  if(abs(n[k])>0.1){depth=min(depth,(size[k]+sign(n[k])*p[k])/abs(n[k]));}
 }
 return depth;
}

// A box against a triangle: the way they overlap least among their faces and the pairs of their edges,
// then its corners under the face and the triangle's edges within it — one inside a surface only where
// it stands higher in the box than the corners, as a shallow fold under a wide box does. With none of
// them, the ball inside it.
fn boxTouch(t:StaticTriangle,n:vec3f,x:vec3f,q:vec4f,size:vec3f,matter:vec2f){
 let face=unturn(q,n);
 var corner:array<vec3f,3>;
 for(var k=0u;k<3u;k++){corner[k]=unturn(q,cornerOf(t,k)-x);}
 let height=-dot(face,corner[0]);
 let gap=height-dot(abs(face),size);
 if(height<0.0||gap>AHEAD){return;}
 var out=vec4f(face,gap);
 for(var k=0u;k<3u;k++){
  var axis=vec3f(0.0);axis[k]=1.0;
  let found=apart(axis,size,corner[0],corner[1],corner[2]);
  if(found.w>AHEAD){return;}
  // The face is kept unless another way out is clearly shorter: no flicker between two near ones.
  if(found.w>out.w+0.001){out=found;}
  for(var e=0u;e<3u;e++){
   let d=cross(axis,corner[(e+1u)%3u]-corner[e]);
   let l=dot(d,d);
   if(l>1e-8){
    let pair=apart(d/sqrt(l),size,corner[0],corner[1],corner[2]);
    if(pair.w>AHEAD){return;}
    if(pair.w>out.w+0.001){out=pair;}
   }
  }
 }
 var way=out.xyz;
 // Out sideways over an edge inside a surface is a step that is not there: out by the face.
 if(dot(way,face)<0.999){
  let edge=overFace(t,n,x);
  if(dot(way,face)<0.0||edge==3u||!edgeActive(t,edge)){way=face;}
 }
 let normal=rotateByQuaternion(q,way);
 let before=touching;
 let byFace=dot(way,face)>0.999;
 var deepest=-AHEAD;
 if(byFace){
  for(var k=0u;k<8u;k++){
   let p=size*vec3f(select(-1.0,1.0,(k&1u)!=0u),select(-1.0,1.0,(k&2u)!=0u),select(-1.0,1.0,(k&4u)!=0u));
   let world=x+rotateByQuaternion(q,p);
   let depth=dot(n,t.a.xyz-world);
   if(depth>-AHEAD&&overFace(t,n,world)==3u){deepest=max(deepest,depth);keep(world,n,depth,matter);}
  }
 }
 for(var k=0u;k<3u;k++){
  let rim=edgeActive(t,k);
  if(!rim&&!byFace){continue;}
  let start=corner[k];let along=corner[(k+1u)%3u]-start;
  var first=0.0;var last=1.0;
  for(var a=0u;a<3u;a++){
   let wide=size[a]+AHEAD*abs(way[a]);
   if(abs(along[a])<1e-9){
    if(abs(start[a])>wide){last=-1.0;}
   }else{
    let s=(-wide-start[a])/along[a];let e=(wide-start[a])/along[a];
    first=max(first,min(s,e));last=min(last,max(s,e));
   }
  }
  if(first>last){continue;}
  for(var end=0u;end<2u;end++){
   let p=start+along*select(first,last,end==1u);
   let depth=depthIn(p,way,size);
   if(depth>select(deepest+0.001,-AHEAD,rim)){keep(x+rotateByQuaternion(q,p),normal,depth,matter);}
  }
 }
 if(touching==before){ballTouch(t,n,x,min(size.x,min(size.y,size.z)),matter);}
}

// The half sizes of the world box about the body.
fn reachOf(q:vec4f,half:vec4f)->vec3f{
 if(half.w==1.0){return vec3f(half.x);}
 if(half.w==2.0){return abs(rotateByQuaternion(q,vec3f(0.0,half.x,0.0)))+half.y;}
 return abs(rotateByQuaternion(q,vec3f(half.x,0.0,0.0)))+abs(rotateByQuaternion(q,vec3f(0.0,half.y,0.0)))+abs(rotateByQuaternion(q,vec3f(0.0,0.0,half.z)));
}

fn findContacts(x:vec3f,q:vec4f,half:vec4f,own:vec2f){
 touching=0u;
 let reach=reachOf(q,half)+AHEAD;
 startWalk(x-reach,x+reach);
 for(var k=nextTriangle();k!=NONE;k=nextTriangle()){
  let t=staticTriangles[k];
  let n=normalize(cross(t.b.xyz-t.a.xyz,t.c.xyz-t.a.xyz));
  // Two matters meet at the mean of each (`world.cpp`).
  let matter=0.5*(own+vec2f(t.a.w,t.b.w));
  centre=x-walked.at;
  if(half.w==1.0){ballTouch(t,n,centre,half.x,matter);}
  else if(half.w==2.0){capsuleTouch(t,n,centre,q,half.xyz,matter);}
  else{boxTouch(t,n,centre,q,half.xyz,matter);}
 }
}

// How much of the move `m` from `x` the body's centre makes before the ball of radius `inner` about
// it meets a face the centre would cross: 1, all of it. A centre never passes a face from its front,
// however fast it falls. Stopped beside the face and not over it, the ball goes on by what still
// parts it from the face's edges: there it is in contact, short of them it would hang on nothing.
fn freeMove(x:vec3f,m:vec3f,inner:f32)->f32{
 var free=1.0;
 startWalk(min(x,x+m),max(x,x+m));
 for(var k=nextTriangle();k!=NONE;k=nextTriangle()){
  let t=staticTriangles[k];let start=x-walked.at;
  let n=normalize(cross(t.b.xyz-t.a.xyz,t.c.xyz-t.a.xyz));
  let toward=-dot(n,m);let height=dot(n,start-t.a.xyz);
  // A move that ends on the face by what 32 bits round is held too: behind it, no step would see it.
  let far=max(length(start),length(start+m));
  if(toward<=0.0||height<0.0||height>toward+1e-4+1e-6*far){continue;}
  if(overFace(t,n,start+m*(height/toward))!=3u){continue;}
  var met=max(0.0,(height-inner)/toward);
  for(var go=0u;go<8u&&met<free;go++){
   let c=start+m*met;
   if(overFace(t,n,c)==3u){break;}
   let gap=length(c-nearestEdge(t,c).xyz)-inner;
   if(gap<0.5*AHEAD){break;}
   met+=gap/length(m);
  }
  free=min(free,met);
 }
 return free;
}

fn simulated(x:vec3f,q:vec4f,half:vec4f)->bool{
 let reach=reachOf(q,half);let to=x-step.eye;
 let gap=length(max(abs(to)-reach,vec3f(0.0)));
 if(step.range>0.0&&gap>step.range){return false;}
 let radius=length(reach);let away=length(to);
 if(away<=radius){return true;}
 let c=clamp(dot(to,step.facing)/away,-1.0,1.0);let s=min(1.0,radius/away);
 if(step.cosHalf<=0.0&&s>=step.sinHalf){return true;}
 return c-(step.cosHalf*sqrt(max(0.0,1.0-s*s))-step.sinHalf*s)>=-1e-4;
}
@group(0) @binding(0) var<uniform> step:DebrisStep;
@group(0) @binding(1) var<storage,read> staticNodes:array<StaticNode>;
@group(0) @binding(2) var<storage,read> staticTriangles:array<StaticTriangle>;
@group(0) @binding(3) var<storage,read_write> bodies:array<DebrisBody>;
@group(0) @binding(4) var<storage,read> worldNodes:array<StaticNode>;
@group(0) @binding(5) var<storage,read> staticBodies:array<StaticBody>;

// The spin a torque `l` gives: the inverse inertia, turned as the body is.
fn spun(q:vec4f,inverse:vec3f,l:vec3f)->vec3f{return rotateByQuaternion(q,inverse*unturn(q,l));}

// The share of a unit impulse along `d` at arm `r` that its point's speed takes.
fn gives(q:vec4f,inverse:vec3f,r:vec3f,d:vec3f)->f32{
 let turn=cross(r,d);
 return 1.0+dot(turn,spun(q,inverse,turn));
}

fn turned(q:vec4f,by:vec3f)->vec4f{
 let d=0.5*by;
 return normalize(q+vec4f(d*q.w+cross(d,q.xyz),-dot(d,q.xyz)));
}

// The radius of the ball inside the shape.
fn innerOf(half:vec4f)->f32{
 if(half.w==1.0){return half.x;}
 if(half.w==2.0){return half.y;}
 return min(half.x,min(half.y,half.z));
}

// How far, squared, the farthest of three points went from the pose `at`, `facing` to `x`, `q`: the
// centre and, as Jolt's `GetSleepTestPoints`, the ends of the body's two longest half sizes.
fn strayed(at:vec3f,facing:vec4f,x:vec3f,q:vec4f,half:vec4f)->f32{
 let reach=reachOf(vec4f(0.0,0.0,0.0,1.0),half);
 let least=min(reach.x,min(reach.y,reach.z));
 let gone=x-at;
 var most=dot(gone,gone);var left=true;
 for(var k=0u;k<3u;k++){
  if(left&&reach[k]==least){left=false;continue;}
  var arm=vec3f(0.0);arm[k]=reach[k];
  let d=gone+rotateByQuaternion(q,arm)-rotateByQuaternion(facing,arm);
  most=max(most,dot(d,d));
 }
 return most;
}

// A body no step moves was, at the step before, where it is: written once, as it stops.
fn settle(index:u32,was:DebrisBody){
 if(all(was.previousPosition.xyz==was.position.xyz)&&all(was.previousRotation==was.rotation)){return;}
 bodies[index].previousPosition=vec4f(was.position.xyz,0.0);
 bodies[index].previousRotation=was.rotation;
}

fn stepBody(index:u32){
 let was=bodies[index];
 if(was.angular.w==0.0||was.angular.w==2.0){settle(index,was);return;}
 // Out of view, it stands where it is, its speed and its clock kept for its return.
 if(!simulated(was.position.xyz,was.rotation,was.half)){
  if(was.angular.w!=3.0){bodies[index].angular.w=3.0;}
  settle(index,was);return;
 }
 let inverse=was.inertia.xyz;let dt=step.dt;
 var x=was.position.xyz;var q=was.rotation;
 var v=(was.linear.xyz+step.gravity*was.inertia.w*dt)*max(0.0,1.0-was.matter.z*dt);
 var w=was.angular.xyz*max(0.0,1.0-was.matter.w*dt);
 findContacts(x,q,was.half,was.matter.xy);
 // What each point leaves at: its bounce where it lands fast enough, else no closer than its gap.
 for(var k=0u;k<touching;k++){
  let c=contacts[k];
  let speed=dot(c.normal,v+cross(w,c.arm));
  var leave=min(0.0,c.depth/dt);
  // The speed this step's gravity gave is no part of the landing: a body at rest would hop for ever.
  if(speed<-step.bounceFrom&&speed<=leave){leave=max(leave,-c.bounce*(speed-dot(c.normal,step.gravity)*was.inertia.w*dt));}
  contacts[k].bounce=leave;
 }
 for(var turn=0u;turn<10u;turn++){
  for(var k=0u;k<touching;k++){
   let c=contacts[k];let r=c.arm;
   let speed=v+cross(w,r);
   let along=speed-c.normal*dot(speed,c.normal);
   let fast=length(along);
   if(fast>1e-6){
    let d=along/fast;
    var slide=c.slide-d*(fast/gives(q,inverse,r,d));
    let most=c.friction*c.push;let much=length(slide);
    if(much>most){slide=slide*(most/much);}
    let more=slide-c.slide;
    v=v+more;w=w+spun(q,inverse,cross(r,more));
    contacts[k].slide=slide;
   }
  }
  for(var k=0u;k<touching;k++){
   let c=contacts[k];let r=c.arm;
   let speed=dot(c.normal,v+cross(w,r));
   let push=max(0.0,c.push+(c.bounce-speed)/gives(q,inverse,r,c.normal));
   let more=c.normal*(push-c.push);
   v=v+more;w=w+spun(q,inverse,cross(r,more));
   contacts[k].push=push;
  }
 }
 let spin=length(w);
 if(spin>was.position.w){w=w*(was.position.w/spin);}
 let inner=innerOf(was.half);
 let travel=v*dt;
 let start=x;
 x=x+travel*freeMove(x,travel,inner);
 q=turned(q,w*dt);
 // The overlap past the slop, read where the move left each point.
 for(var turn=0u;turn<2u;turn++){
  for(var k=0u;k<touching;k++){
   let c=contacts[k];let r=c.arm;
   let over=c.depth-dot(c.normal,x-start+cross(w*dt,r))-step.slop;
   if(over>0.0){x=x+c.normal*(0.2*min(over,0.2));}
  }
 }
 var still=was.linear.w+dt;var at=was.at;var facing=was.facing;
 if(strayed(at.xyz,facing,x,q,was.half)>0.0009){still=0.0;at=vec4f(x,0.0);facing=q;}
 var state=1.0;
 if(still>=0.5&&touching>0u){state=2.0;v=vec3f(0.0);w=vec3f(0.0);}
 bodies[index]=DebrisBody(vec4f(x,was.position.w),q,vec4f(v,still),vec4f(w,state),was.half,was.inertia,was.matter,at,facing,vec4f(was.position.xyz,0.0),was.rotation);
}

@compute @workgroup_size(64) fn stepDebris(@builtin(global_invocation_id) id:vec3u){
 if(id.x<u32(step.count)){stepBody(id.x);}
}

// The origin moved by `step.shift`: the places each body holds are from the new one.
@compute @workgroup_size(64) fn shiftDebris(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=u32(step.count)){return;}
 let by=vec4f(step.shift,0.0);
 bodies[id.x].position-=by;
 bodies[id.x].at-=by;
 bodies[id.x].previousPosition-=by;
}
