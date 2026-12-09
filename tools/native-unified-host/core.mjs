import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

export const MAX_LAYOUT_BYTES = 2 * 1024 * 1024;
export const MAX_FRAME_BYTES = 32 * 1024 * 1024;
export const MAX_DIMENSION = 8192;
export function VerifyLayout(source) {
	if (typeof source !== 'string' || !source.trim()) throw new Error('Layout source must be nonempty text');
	if (Buffer.byteLength(source, 'utf8') > MAX_LAYOUT_BYTES) throw new Error('Layout exceeds 2 MiB');
	return createHash('sha256').update(source).digest('hex');
}
export function VerifySize(width, height) {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) throw new Error('Invalid viewport; each dimension must be 1–8192');
}
export function ParseBmpHeader(bytes) {
	if (!Buffer.isBuffer(bytes) || bytes.length < 54 || bytes.toString('ascii', 0, 2) !== 'BM') throw new Error('Not a Windows BMP');
	const declared = bytes.readUInt32LE(2);
	const pixelsOffset = bytes.readUInt32LE(10);
	const dibSize = bytes.readUInt32LE(14);
	const width = bytes.readInt32LE(18);
	const signedHeight = bytes.readInt32LE(22);
	const bitDepth = bytes.readUInt16LE(28);
	const compression = bytes.readUInt32LE(30);
	if (dibSize < 40 || declared !== bytes.length || pixelsOffset < 54 || pixelsOffset >= declared || width < 1 || signedHeight === 0 || Math.abs(signedHeight) > MAX_DIMENSION || width > MAX_DIMENSION || ![24,32].includes(bitDepth) || compression !== 0) throw new Error('Invalid or unsupported BMP frame');
	const height = Math.abs(signedHeight);
	const rowBytes = Math.floor((width * bitDepth + 31) / 32) * 4;
	if (pixelsOffset + rowBytes * height > bytes.length) throw new Error('Truncated BMP pixels');
	return { width, height, bitDepth };
}
export function CreateSession() {
	return { id: randomUUID(), sequence: 0, last: null };
}
export async function ReadFrame(framePath, root) {
	if (typeof framePath !== 'string' || !isAbsolute(framePath)) throw new Error('Native frame path must be absolute');
	const path = resolve(framePath);
	const base = resolve(root);
	const separator = process.platform === 'win32' ? '\\' : '/';
	const pathKey = process.platform === 'win32' ? path.toLowerCase() : path;
	const baseKey = process.platform === 'win32' ? base.toLowerCase() : base;
	if (!pathKey.startsWith(baseKey + separator)) throw new Error('Native frame is outside the configured frame directory');
	const info = await stat(path);
	if (!info.isFile() || info.size > MAX_FRAME_BYTES || info.size < 54) throw new Error('Frame size is invalid');
	const bytes = await readFile(path);
	const meta = ParseBmpHeader(bytes);
	return { bytes, meta };
}
