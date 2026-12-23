// Written for a three.js from years ago, in a project that is on r170.
import * as THREE from 'three';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.outputEncoding = THREE.sRGBEncoding;

const floor = new THREE.Mesh(new THREE.PlaneBufferGeometry(10, 10), new THREE.MeshStandardMaterial());
const texture = new THREE.TextureLoader().load('wood.jpg');
texture.encoding = THREE.sRGBEncoding;
floor.material.map = texture;
