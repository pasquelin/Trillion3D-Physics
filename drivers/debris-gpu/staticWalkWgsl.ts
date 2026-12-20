// The walk of the static world: the tree over its bodies, and, for each body whose box is met, the tree
// over that body's triangles. Both share one stack, the body's nodes over the world's.
import { LEAF_BIT, STATIC_STACK } from './debrisLayout.ts'

export const STATIC_WALK_WGSL = `
const NONE=0xffffffffu;
var<private> stack:array<u32,${STATIC_STACK}>;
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

// The next triangle whose leaf the box meets, its body in \`walked\`; NONE past the last.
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
   if((node.b&${LEAF_BIT}u)==0u){stack[held]=node.a;stack[held+1u]=node.b;held+=2u;}
   else{
    let count=node.b&${LEAF_BIT - 1}u;
    if(inBody){triangleAt=walked.triangles+node.a;triangleEnd=triangleAt+count;}
    else{bodyAt=node.a;bodyEnd=node.a+count;}
   }
  }
  if(!inBody){base=held;}
 }
 return NONE;
}`
