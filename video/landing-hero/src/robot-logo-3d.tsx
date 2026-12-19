import React, {useEffect, useMemo} from 'react';
import {ThreeCanvas} from '@remotion/three';
import {useLoader} from '@react-three/fiber';
import {CanvasTexture, SRGBColorSpace, TextureLoader} from 'three';
import {staticFile, useCurrentFrame} from 'remotion';

// The face is sampled from the original logo; the eyes are vertically compressed
// in the texture, preserving their original gradient and shape when open.
const RobotMesh: React.FC = () => {
  const frame = useCurrentFrame();
  const source = useLoader(TextureLoader, staticFile('logo.png'));
  const image = source.image as HTMLImageElement;
  const blink = (center: number) => Math.max(0, 1-Math.abs(frame-center)/3);
  const openness = 1-.9*Math.max(blink(68),blink(130));
  const texture = useMemo(() => {
    const canvas=document.createElement('canvas');
    canvas.width=512; canvas.height=512;
    const ctx=canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    ctx.drawImage(image,0,0,512,512);
    for (const x of [132,237]) {
      ctx.clearRect(x,263,58,115);
      const height=115*openness;
      ctx.drawImage(image,x,263,58,115,x,263+(115-height)/2,58,height);
    }
    const result=new CanvasTexture(canvas);
    result.colorSpace=SRGBColorSpace;
    return result;
  },[image,openness]);
  useEffect(()=>()=>texture.dispose(),[texture]);
  const yaw=.20*Math.sin((frame-12)/40);
  return <group rotation={[.035*Math.sin(frame/35),yaw,.02*Math.sin(frame/50)]}>
    {[-.10,-.08,-.06,-.04,-.02].map(z=><mesh key={z} position={[0,0,z]}>
      <planeGeometry args={[2,2]}/><meshBasicMaterial map={texture} color="#706b86" transparent alphaTest={.02} depthWrite={false} />
    </mesh>)}
    <mesh><planeGeometry args={[2,2]}/><meshBasicMaterial map={texture} transparent alphaTest={.02} depthWrite={false}/></mesh>
  </group>;
};
export const RobotLogo3D: React.FC<{size?:number}> = ({size=102}) => <span style={{display:'inline-flex',width:size,height:size,flexShrink:0}}>
  <ThreeCanvas width={size} height={size} camera={{position:[0,0,3],fov:38}} style={{background:'transparent'}}>
    <RobotMesh/>
  </ThreeCanvas>
</span>;
