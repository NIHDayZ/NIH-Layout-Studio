import { createHash } from 'node:crypto';

export function ParseNativeGeometry(content, width, height) {
	if (typeof content !== 'string' || content.length > 4 * 1024 * 1024) throw new Error('Invalid native geometry data');
	const rows = [], paths = new Set();
	for (const line of content.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const fields = line.trim().split(/\s+/);
		// Enfusion may emit an unnamed widget without a nameHex token. In that
		// case the record contains path, visibility, and eight dimensions.
		// Never infer a missing dimension or assign a fabricated widget name.
		if (fields.length !== 11 && fields.length !== 10) throw new Error(`Invalid native geometry field count: ${fields.length}`);
		const [path, visibility] = fields;
		const nameHex = fields.length === 11 ? fields[2] : null;
		const coords = fields.slice(fields.length === 11 ? 3 : 2);
		if (!/^\d+(?:\.\d+)*$/.test(path) || paths.has(path)) throw new Error(`Invalid or duplicate native widget path: ${path}`);
		if (!/^[01]$/.test(visibility) || (nameHex !== null && !/^(?:[0-9a-fA-F]{2})+$/.test(nameHex))) throw new Error(`Invalid native widget metadata at ${path}`);
		const nums = coords.map(Number);
		if (nums.length !== 8 || nums.some(n => !Number.isFinite(n))) throw new Error(`Invalid native dimensions at ${path}`);
		const [x,y,w,h,lx,ly,lw,lh] = nums;
		if (w < 0 || h < 0 || lw < 0 || lh < 0) throw new Error(`Negative native rectangle at ${path}`);
		const name = nameHex === null ? '' : Buffer.from(nameHex, 'hex').toString('utf8');
		if (nameHex !== null && (!name || name.includes('\uFFFD'))) throw new Error(`Invalid widget name at ${path}`);
		rows.push({path,name,visible:visibility === '1',x,y,width:w,height:h,local:{x:lx,y:ly,width:lw,height:lh}});
		paths.add(path);
	}
	if (!rows.length || rows.length > 25000) throw new Error('Native geometry empty or too large');
	if (rows[0].path !== '0') throw new Error('Native geometry root path must be 0');
	// The native framebuffer has viewport dimensions; the root widget need not fill it.
	// BMP dimensions are validated separately by the host before accepting a frame.
	for (const row of rows.slice(1)) {
		const ancestor = row.path.slice(0,row.path.lastIndexOf('.'));
		if (!paths.has(ancestor)) throw new Error(`Missing native geometry parent for ${row.path}`);
	}
	return rows;
}
export function LayoutHash(source) { return createHash('sha256').update(source).digest('hex'); }
