"use client";

import { Canvas } from "@react-three/fiber";
import { Instance, Instances, OrbitControls } from "@react-three/drei";
import { useMemo } from "react";
import type { BoardNode } from "@/lib/client/board-types";
import { lensMeta } from "@/lib/lens-meta";

interface Board3DProps {
  nodes: BoardNode[];
  links: Array<{ from: string; to: string }>;
  visible: boolean;
  onSelect: (id: string) => void;
}

const MAX_NODES = 300;

/** x = publication time (or trail order), y = trust, z = cluster lane. */
function positionFor(node: BoardNode, index: number, clusterIndex: number): [number, number, number] {
  const time = node.publishedAt ? new Date(node.publishedAt).getTime() : NaN;
  const x = Number.isFinite(time) ? (time - Date.UTC(2015, 0, 1)) / (1000 * 60 * 60 * 24 * 30) : index * 1.6;
  return [(x % 240) - 120, (node.trustScore - 50) / 6, clusterIndex * 14 - 28];
}

export default function Board3D({ nodes, links, visible, onSelect }: Board3DProps) {
  const capped = nodes.slice(0, MAX_NODES);
  const clusters = useMemo(() => [...new Set(capped.map((node) => node.cluster))].sort(), [capped]);
  const positions = useMemo(() => {
    const map = new Map<string, [number, number, number]>();
    capped.forEach((node, index) => map.set(node.id, positionFor(node, index, Math.max(0, clusters.indexOf(node.cluster)))));
    return map;
  }, [capped, clusters]);

  const linePositions = useMemo(() => {
    const coords: number[] = [];
    for (const link of links) {
      const a = positions.get(link.from);
      const b = positions.get(link.to);
      if (a && b) coords.push(...a, ...b);
    }
    return new Float32Array(coords);
  }, [links, positions]);

  return (
    <div className="h-[68vh] overflow-hidden rounded-xl border border-ink-700 bg-ink-950">
      <Canvas
        camera={{ position: [0, 18, 78], fov: 48 }}
        frameloop={visible ? "demand" : "never"}
        dpr={[1, 1.75]}
        gl={{ antialias: true, powerPreference: "low-power" }}
      >
        <color attach="background" args={["#080b12"]} />
        <ambientLight intensity={0.85} />
        <directionalLight position={[20, 40, 20]} intensity={0.5} />
        <gridHelper args={[260, 26, "#1e2940", "#101624"]} position={[0, -9, 0]} />
        <Instances limit={MAX_NODES} range={capped.length}>
          <sphereGeometry args={[1.1, 18, 18]} />
          <meshStandardMaterial roughness={0.45} metalness={0.15} />
          {capped.map((node) => {
            const position = positions.get(node.id) ?? [0, 0, 0];
            return (
              <Instance
                key={node.id}
                position={position}
                color={lensMeta(node.lens).color}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(node.id);
                }}
              />
            );
          })}
        </Instances>
        {linePositions.length > 0 && (
          <lineSegments>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[linePositions, 3]} />
            </bufferGeometry>
            <lineBasicMaterial color="#2a3854" transparent opacity={0.55} />
          </lineSegments>
        )}
        <OrbitControls enableDamping={false} makeDefault />
      </Canvas>
    </div>
  );
}
