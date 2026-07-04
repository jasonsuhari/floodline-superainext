'use client'

import { useEffect, useRef } from 'react'
import mapboxgl from 'mapbox-gl'
import * as THREE from 'three'
import type { LatLng, OohMapPoint, SingaporeOohAsset, SingaporeOohType } from '@/types'

const LAYER_ID = 'faultline-ooh-billboards-3d'
const MAX_OOH_MESHES = 9000
const METERS_PER_LAT = 110540
const METERS_PER_LNG = 111320
const CYL_AXIS = new THREE.Vector3(0, 1, 0)
const ZERO_MTX = new THREE.Matrix4().makeScale(0, 0, 0)

interface MtSpec { w: number; h: number; cl: number; hasPole: boolean }

const MT_SPEC: Record<string, MtSpec> = {
  bb: { w: 12,  h: 5,   cl: 4, hasPole: true  },
  db: { w: 14,  h: 7,   cl: 5, hasPole: true  },
  bs: { w: 1.5, h: 2,   cl: 0, hasPole: false },
  ds: { w: 2,   h: 1.5, cl: 2, hasPole: true  },
  mu: { w: 8,   h: 6,   cl: 0, hasPole: false },
  sf: { w: 1.2, h: 1.8, cl: 1, hasPole: true  },
  tr: { w: 1.5, h: 1.2, cl: 1, hasPole: true  },
}
const FALLBACK_SPEC: MtSpec = { w: 4, h: 2, cl: 2, hasPole: true }

const MT_COLOR: Record<string, THREE.Color> = {
  bb: new THREE.Color(1,     0.812, 0.361),
  db: new THREE.Color(0.286, 0.569, 1    ),
  bs: new THREE.Color(0.569, 0.839, 0.769),
  ds: new THREE.Color(0.471, 0.863, 1    ),
  mu: new THREE.Color(1,     0.455, 0.627),
  sf: new THREE.Color(0.761, 0.627, 1    ),
  tr: new THREE.Color(1,     0.592, 0.325),
}
const FALLBACK_COLOR = new THREE.Color(0.87, 0.89, 0.93)

interface LayerState {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.Camera
  faceMesh: THREE.InstancedMesh
  backMesh: THREE.InstancedMesh
  leftPoleMesh: THREE.InstancedMesh
  rightPoleMesh: THREE.InstancedMesh
  capacity: number
}

interface Props {
  oohPoints: OohMapPoint[]
  singaporeAssets?: SingaporeOohAsset[]
  map: mapboxgl.Map | null
}

interface MeshAsset {
  id: string
  position: LatLng
  mediaTypeCode: string
}

const SG_TYPE_TO_MEDIA: Record<SingaporeOohType, string> = {
  billboard: 'bb',
  'bus-shelter': 'bs',
  'bus-stop': 'bs',
  'mrt-station': 'tr',
  'lrt-station': 'tr',
  'transit-ad': 'tr',
  column: 'sf',
  screen: 'ds',
  other: 'sf',
}

const rVec = new THREE.Vector3()
const uVec = new THREE.Vector3()
const nVec = new THREE.Vector3()
const cVec = new THREE.Vector3()
const sVec = new THREE.Vector3()
const eVec = new THREE.Vector3()
const dVec = new THREE.Vector3()
const midVec = new THREE.Vector3()
const panelMtx = new THREE.Matrix4()
const backMtx = new THREE.Matrix4()
const poleMtx = new THREE.Matrix4()
const quat = new THREE.Quaternion()

function idToHeading(id: string): number {
  let h = 5381
  for (let i = 0; i < id.length; i++) h = ((h << 5) + h) ^ id.charCodeAt(i)
  return ((h >>> 0) / 0xffffffff) * 360
}

function coord(lng: number, lat: number, altM: number) {
  return mapboxgl.MercatorCoordinate.fromLngLat([lng, lat], altM)
}

function setPanelMatrix(mesh: THREE.InstancedMesh, index: number, corners: mapboxgl.MercatorCoordinate[]) {
  const [lb, rb, rt, lt] = corners
  rVec.set(rb.x - lb.x, rb.y - lb.y, rb.z - lb.z)
  uVec.set(lt.x - lb.x, lt.y - lb.y, lt.z - lb.z)
  nVec.crossVectors(rVec, uVec).normalize()
  cVec.set(
    (lb.x + rb.x + rt.x + lt.x) / 4,
    (lb.y + rb.y + rt.y + lt.y) / 4,
    (lb.z + rb.z + rt.z + lt.z) / 4,
  )

  panelMtx.set(
    rVec.x, uVec.x, nVec.x, cVec.x,
    rVec.y, uVec.y, nVec.y, cVec.y,
    rVec.z, uVec.z, nVec.z, cVec.z,
    0,      0,      0,      1,
  )
  mesh.setMatrixAt(index, panelMtx)
}

function setBackMatrix(mesh: THREE.InstancedMesh, index: number) {
  backMtx.copy(panelMtx)
  const el = backMtx.elements
  el[0] *= 1.1;  el[1] *= 1.1;  el[2] *= 1.1
  el[4] *= 1.15; el[5] *= 1.15; el[6] *= 1.15
  mesh.setMatrixAt(index, backMtx)
}

function setPoleMatrix(mesh: THREE.InstancedMesh, index: number, start: mapboxgl.MercatorCoordinate, end: mapboxgl.MercatorCoordinate, radius: number) {
  sVec.set(start.x, start.y, start.z)
  eVec.set(end.x, end.y, end.z)
  dVec.subVectors(eVec, sVec)
  const len = dVec.length()
  if (len < 1e-12) {
    mesh.setMatrixAt(index, ZERO_MTX)
    return
  }

  dVec.divideScalar(len)
  midVec.addVectors(sVec, eVec).multiplyScalar(0.5)
  if (dVec.dot(CYL_AXIS) < -0.9999) {
    poleMtx.makeRotationX(Math.PI)
  } else {
    quat.setFromUnitVectors(CYL_AXIS, dVec)
    poleMtx.makeRotationFromQuaternion(quat)
  }
  poleMtx.scale(new THREE.Vector3(radius, len, radius))
  poleMtx.setPosition(midVec)
  mesh.setMatrixAt(index, poleMtx)
}

function createState(map: mapboxgl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext, capacity: number): LayerState {
  const renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true })
  renderer.autoClear = false

  const scene = new THREE.Scene()
  const camera = new THREE.Camera()
  camera.matrixAutoUpdate = false
  scene.add(new THREE.AmbientLight(0xffffff, 1.15))

  const faceMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), capacity)
  const backMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x1d252b, side: THREE.DoubleSide }), capacity)
  const leftPoleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6), new THREE.MeshBasicMaterial({ color: 0x2f3a40 }), capacity)
  const rightPoleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6), new THREE.MeshBasicMaterial({ color: 0x2f3a40 }), capacity)

  for (const mesh of [faceMesh, backMesh, leftPoleMesh, rightPoleMesh]) {
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let i = 0; i < capacity; i++) mesh.setMatrixAt(i, ZERO_MTX)
    mesh.instanceMatrix.needsUpdate = true
    scene.add(mesh)
  }

  return { renderer, scene, camera, faceMesh, backMesh, leftPoleMesh, rightPoleMesh, capacity }
}

function disposeState(state: LayerState) {
  for (const mesh of [state.faceMesh, state.backMesh, state.leftPoleMesh, state.rightPoleMesh]) {
    state.scene.remove(mesh)
    mesh.geometry.dispose()
    ;(mesh.material as THREE.Material).dispose()
  }
  state.renderer.dispose()
}

function updateInstances(map: mapboxgl.Map, state: LayerState, points: MeshAsset[]) {
  const count = Math.min(points.length, state.capacity)
  const color = new THREE.Color()

  for (let i = 0; i < count; i++) {
    const pt = points[i]
    const spec = MT_SPEC[pt.mediaTypeCode] ?? FALLBACK_SPEC
    const lngScale = METERS_PER_LNG * Math.cos(pt.position.lat * Math.PI / 180)
    const heading = idToHeading(pt.id) * Math.PI / 180
    const sideE = Math.sin(heading + Math.PI / 2)
    const sideN = Math.cos(heading + Math.PI / 2)
    const halfWidth = spec.w / 2

    const leftLng = pt.position.lng + (-sideE * halfWidth) / lngScale
    const leftLat = pt.position.lat + (-sideN * halfWidth) / METERS_PER_LAT
    const rightLng = pt.position.lng + (sideE * halfWidth) / lngScale
    const rightLat = pt.position.lat + (sideN * halfWidth) / METERS_PER_LAT
    const terrain = map.queryTerrainElevation([pt.position.lng, pt.position.lat], { exaggerated: false }) ?? 0
    const baseZ = terrain + spec.cl
    const topZ = baseZ + spec.h
    const meterScale = coord(pt.position.lng, pt.position.lat, terrain).meterInMercatorCoordinateUnits()
    const poleRadius = Math.max(0.055, spec.w * 0.007) * meterScale

    const corners = [
      coord(leftLng, leftLat, baseZ),
      coord(rightLng, rightLat, baseZ),
      coord(rightLng, rightLat, topZ),
      coord(leftLng, leftLat, topZ),
    ]

    setPanelMatrix(state.faceMesh, i, corners)
    setBackMatrix(state.backMesh, i)
    color.copy(MT_COLOR[pt.mediaTypeCode] ?? FALLBACK_COLOR)
    state.faceMesh.setColorAt(i, color)

    if (spec.hasPole && spec.cl > 0) {
      setPoleMatrix(state.leftPoleMesh, i, coord(leftLng, leftLat, terrain), coord(leftLng, leftLat, baseZ), poleRadius)
      setPoleMatrix(state.rightPoleMesh, i, coord(rightLng, rightLat, terrain), coord(rightLng, rightLat, baseZ), poleRadius)
    } else {
      state.leftPoleMesh.setMatrixAt(i, ZERO_MTX)
      state.rightPoleMesh.setMatrixAt(i, ZERO_MTX)
    }
  }

  for (let i = count; i < state.capacity; i++) {
    state.faceMesh.setMatrixAt(i, ZERO_MTX)
    state.backMesh.setMatrixAt(i, ZERO_MTX)
    state.leftPoleMesh.setMatrixAt(i, ZERO_MTX)
    state.rightPoleMesh.setMatrixAt(i, ZERO_MTX)
  }

  if (state.faceMesh.instanceColor) state.faceMesh.instanceColor.needsUpdate = true
  state.faceMesh.instanceMatrix.needsUpdate = true
  state.backMesh.instanceMatrix.needsUpdate = true
  state.leftPoleMesh.instanceMatrix.needsUpdate = true
  state.rightPoleMesh.instanceMatrix.needsUpdate = true
}

function toMeshAssets(oohPoints: OohMapPoint[], singaporeAssets: SingaporeOohAsset[] = []): MeshAsset[] {
  return [
    ...oohPoints.map(point => ({
      id: point.id,
      position: point.position,
      mediaTypeCode: point.mediaTypeCode,
    })),
    ...singaporeAssets.map(asset => ({
      id: asset.id,
      position: asset.position,
      mediaTypeCode: SG_TYPE_TO_MEDIA[asset.type],
    })),
  ]
}

export default function OohBillboardMeshLayer({ oohPoints, singaporeAssets = [], map }: Props) {
  const pointsRef = useRef<MeshAsset[]>(toMeshAssets(oohPoints, singaporeAssets))
  useEffect(() => {
    pointsRef.current = toMeshAssets(oohPoints, singaporeAssets)
    map?.triggerRepaint()
  }, [map, oohPoints, singaporeAssets])

  useEffect(() => {
    if (!map) return

    let state: LayerState | null = null
    let removed = false

    const customLayer: mapboxgl.CustomLayerInterface = {
      id: LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      slot: 'top',
      onAdd: (_map, gl) => {
        state = createState(map, gl, Math.max(MAX_OOH_MESHES, pointsRef.current.length, 1))
      },
      render: (_gl, matrix) => {
        if (!state) return
        state.camera.projectionMatrix.fromArray(matrix)
        updateInstances(map, state, pointsRef.current)
        state.renderer.resetState()
        state.renderer.render(state.scene, state.camera)
        map.triggerRepaint()
      },
      onRemove: () => {
        removed = true
        if (!state) return
        disposeState(state)
        state = null
      },
    }

    const addLayer = () => {
      if (removed || map.getLayer(LAYER_ID)) return
      map.addLayer(customLayer)
      map.triggerRepaint()
    }

    if (map.isStyleLoaded()) addLayer()
    else map.once('style.load', addLayer)
    map.on('style.load', addLayer)

    return () => {
      removed = true
      map.off('style.load', addLayer)
      if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID)
    }
  }, [map])

  return null
}
