import React from 'react';
import {ThreeCanvas} from '@remotion/three';
import {interpolate, useCurrentFrame} from 'remotion';
import {Vector3, Quaternion} from 'three';

// A source node sends a pulse through the router to three model nodes.
// The scene is sampled from the frame number, not a real-time animation loop.
const routes: readonly [number, number, number][] = [
  [1.3, 0.85, 0], [1.45, 0, 0.18], [1.3, -0.85, 0],
];
const up = new Vector3(0, 1, 0);
const line = (a: Vector3, b: Vector3) => {
  const delta = new Vector3().subVectors(b, a);
  return {
    midpoint: new Vector3().addVectors(a, b).multiplyScalar(0.5),
    rotation: new Quaternion().setFromUnitVectors(up, delta.clone().normalize()),
    length: delta.length(),
  };
};
const core = new Vector3(0, 0, 0);
const source = new Vector3(-1.5, 0, 0);
const pipes = [line(source, core), ...routes.map(([x,y,z]) => line(core,new Vector3(x,y,z)))];

export const IntroOrbit: React.FC = () => {
  const frame = useCurrentFrame();
  const alpha = interpolate(frame, [0, 14, 125, 145], [0, 0.85, 0.85, 0], {extrapolateLeft:'clamp', extrapolateRight:'clamp'});
  // One incoming pulse followed by three outgoing pulses, repeated in a bounded cycle.
  const cycle = (frame % 90) / 90;
  const incoming = Math.min(1, cycle / .42);
  const outgoing = Math.max(0, Math.min(1, (cycle - .42) / .42));
  const incomingAlpha = cycle < .42 ? 1 : 0;
  const outgoingAlpha = cycle >= .42 && cycle < .84 ? 1 : 0;
  return <div style={{position:'absolute',left:0,top:280,width:240,height:240,opacity:alpha,pointerEvents:'none'}}>
    <ThreeCanvas width={240} height={240} camera={{position:[0,0,6],fov:42}} style={{background:'transparent'}}>
      <ambientLight intensity={1.2}/><directionalLight position={[3,4,5]} intensity={3}/>
      <group rotation={[0.12, Math.sin(frame / 55) * .22, 0]}>
        {pipes.map((pipe, index) => <mesh key={index} position={pipe.midpoint} quaternion={pipe.rotation}>
          <cylinderGeometry args={[.018,.018,pipe.length,8]}/><meshStandardMaterial color="#5cc9db" emissive="#22798a" emissiveIntensity={.5}/>
        </mesh>)}
        <mesh position={source}><boxGeometry args={[.38,.48,.24]}/><meshStandardMaterial color="#93aaff" metalness={.3} roughness={.36}/></mesh>
        <mesh rotation={[.4,frame*.014,.2]}><octahedronGeometry args={[.34,0]}/><meshStandardMaterial color="#82eff2" metalness={.5} roughness={.28}/></mesh>
        {routes.map((position,index) => <mesh key={index} position={position}><sphereGeometry args={[.15,16,16]}/><meshStandardMaterial color={index===1?'#c3adff':'#b2ffa5'}/></mesh>)}
        <mesh position={[source.x * (1-incoming),0,0]} visible={incomingAlpha > 0}><sphereGeometry args={[.075,12,12]}/><meshBasicMaterial color="#ffffff"/></mesh>
        {routes.map(([x,y,z],index)=><mesh key={index} position={[x*outgoing,y*outgoing,z*outgoing]} visible={outgoingAlpha > 0}><sphereGeometry args={[.07,12,12]}/><meshBasicMaterial color="#ffffff"/></mesh>)}
      </group>
    </ThreeCanvas>
  </div>;
};
