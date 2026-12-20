// One fixed step of every awake debris body, each alone against the static world: gravity and
// damping, its contacts (`debrisContactsWgsl.ts`), sequential impulses on their points — a push each,
// and the friction its push allows —, the move, held short of the faces its centre would cross, what
// is left of the overlap taken out of its place, and the rest of a body that stays in its place.
//
// `debrisStep.wgsl` is this text, printed (`printWgsl.ts`) for a host that runs no TypeScript.
import { DEBRIS_CONTACTS_WGSL, ROTATE_WGSL } from './debrisContactsWgsl.ts'
import {
  DEBRIS_BODY_WGSL,
  DEBRIS_SHAPE,
  DEBRIS_STATE,
  DEBRIS_STEP_WGSL,
  STATIC_BODY_WGSL,
  STATIC_NODE_WGSL,
  STATIC_TRIANGLE_WGSL,
} from './debrisLayout.ts'
import { DEBRIS_VIEW_WGSL } from './debrisViewWgsl.ts'
import { STATIC_WALK_WGSL } from './staticWalkWgsl.ts'

/** Passes over the contacts a step: Jolt's `mNumVelocitySteps` and `mNumPositionSteps`. */
const VELOCITY_PASSES = 10,
  POSITION_PASSES = 2
/** The share of an overlap a position pass takes out, and the most of it a pass reads, metres:
 *  Jolt's `mBaumgarte` and `mMaxPenetrationDistance`. */
const TAKEN_OUT = 0.2,
  MOST_OUT = 0.2
/** A body is at rest once it has stayed about one place for this long, s, no point of it farther than
 *  this speed, m/s, would take it: Jolt's `mTimeBeforeSleep` and `mPointVelocitySleepThreshold`, and
 *  its test (`Body::UpdateSleepStateInternal`), which reads places and no speed: what trembles rests.
 *  Jolt grows a ball about each point, of that radius at most: a point going one way crosses the whole
 *  ball. Here each is measured from where it stood as the clock began: it may go the ball's width. */
const REST_SPEED = 0.03,
  REST_TIME = 0.5,
  REST_REACH = 2 * REST_SPEED * REST_TIME

/** Bodies a workgroup steps. */
export const DEBRIS_GROUP = 64

const OWN = `@group(0) @binding(0) var<uniform> step:DebrisStep;
@group(0) @binding(1) var<storage,read> staticNodes:array<StaticNode>;
@group(0) @binding(2) var<storage,read> staticTriangles:array<StaticTriangle>;
@group(0) @binding(3) var<storage,read_write> bodies:array<DebrisBody>;
@group(0) @binding(4) var<storage,read> worldNodes:array<StaticNode>;
@group(0) @binding(5) var<storage,read> staticBodies:array<StaticBody>;

// The spin a torque \`l\` gives: the inverse inertia, turned as the body is.
fn spun(q:vec4f,inverse:vec3f,l:vec3f)->vec3f{return rotateByQuaternion(q,inverse*unturn(q,l));}

// The share of a unit impulse along \`d\` at arm \`r\` that its point's speed takes.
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
 if(half.w==${DEBRIS_SHAPE.sphere}.0){return half.x;}
 if(half.w==${DEBRIS_SHAPE.capsule}.0){return half.y;}
 return min(half.x,min(half.y,half.z));
}

// How far, squared, the farthest of three points went from the pose \`at\`, \`facing\` to \`x\`, \`q\`: the
// centre and, as Jolt's \`GetSleepTestPoints\`, the ends of the body's two longest half sizes.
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
 if(was.angular.w==${DEBRIS_STATE.empty}.0||was.angular.w==${DEBRIS_STATE.asleep}.0){settle(index,was);return;}
 // Out of view, it stands where it is, its speed and its clock kept for its return.
 if(!simulated(was.position.xyz,was.rotation,was.half)){
  if(was.angular.w!=${DEBRIS_STATE.paused}.0){bodies[index].angular.w=${DEBRIS_STATE.paused}.0;}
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
 for(var turn=0u;turn<${VELOCITY_PASSES}u;turn++){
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
 for(var turn=0u;turn<${POSITION_PASSES}u;turn++){
  for(var k=0u;k<touching;k++){
   let c=contacts[k];let r=c.arm;
   let over=c.depth-dot(c.normal,x-start+cross(w*dt,r))-step.slop;
   if(over>0.0){x=x+c.normal*(${TAKEN_OUT}*min(over,${MOST_OUT}));}
  }
 }
 var still=was.linear.w+dt;var at=was.at;var facing=was.facing;
 if(strayed(at.xyz,facing,x,q,was.half)>${REST_REACH * REST_REACH}){still=0.0;at=vec4f(x,0.0);facing=q;}
 var state=${DEBRIS_STATE.awake}.0;
 if(still>=${REST_TIME}&&touching>0u){state=${DEBRIS_STATE.asleep}.0;v=vec3f(0.0);w=vec3f(0.0);}
 bodies[index]=DebrisBody(vec4f(x,was.position.w),q,vec4f(v,still),vec4f(w,state),was.half,was.inertia,was.matter,at,facing,vec4f(was.position.xyz,0.0),was.rotation);
}

@compute @workgroup_size(${DEBRIS_GROUP}) fn stepDebris(@builtin(global_invocation_id) id:vec3u){
 if(id.x<u32(step.count)){stepBody(id.x);}
}

// The origin moved by \`step.shift\`: the places each body holds are from the new one.
@compute @workgroup_size(${DEBRIS_GROUP}) fn shiftDebris(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=u32(step.count)){return;}
 let by=vec4f(step.shift,0.0);
 bodies[id.x].position-=by;
 bodies[id.x].at-=by;
 bodies[id.x].previousPosition-=by;
}`

/** The whole program, its entry points `stepDebris` and `shiftDebris`: what each part names is declared before it. */
export const DEBRIS_STEP_PROGRAM = [
  DEBRIS_STEP_WGSL,
  DEBRIS_BODY_WGSL,
  STATIC_NODE_WGSL,
  STATIC_TRIANGLE_WGSL,
  STATIC_BODY_WGSL,
  STATIC_WALK_WGSL,
  ROTATE_WGSL,
  DEBRIS_CONTACTS_WGSL,
  DEBRIS_VIEW_WGSL,
  OWN,
].join('\n')
