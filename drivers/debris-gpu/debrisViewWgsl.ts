// The rule the Jolt driver pauses decorative bodies by (`drivers/jolt/world/report.cpp`, `place`): a
// body is simulated when its box is within the range of the eye and the ball about that box reaches
// into the view cone. The cosine of a sum of angles stands for the sum.
export const DEBRIS_VIEW_WGSL = `
fn simulated(x:vec3f,q:vec4f,half:vec4f)->bool{
 let reach=reachOf(q,half);let to=x-step.eye;
 let gap=length(max(abs(to)-reach,vec3f(0.0)));
 if(step.range>0.0&&gap>step.range){return false;}
 let radius=length(reach);let away=length(to);
 if(away<=radius){return true;}
 let c=clamp(dot(to,step.facing)/away,-1.0,1.0);let s=min(1.0,radius/away);
 if(step.cosHalf<=0.0&&s>=step.sinHalf){return true;}
 return c-(step.cosHalf*sqrt(max(0.0,1.0-s*s))-step.sinHalf*s)>=-1e-4;
}`
