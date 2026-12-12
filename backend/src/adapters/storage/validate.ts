import { extname } from 'node:path';
import { E } from '../../errors';
import { IMAGE_EXT_WHITELIST, MAX_IMAGE_BYTES } from './types';

/** 通过文件头魔数确认真实图片类型，防止改扩展名上传可执行/脚本内容。 */
export function sniffImageExt(buf: Buffer): '.jpg' | '.png' | '.webp' | '.gif' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (buf.length >= 6 && ['GIF87a', 'GIF89a'].includes(buf.subarray(0, 6).toString('ascii'))) return '.gif';
  return null;
}

export function validateImageUpload(filename: string, buf: Buffer): { ext: string } {
  if (buf.length === 0) throw E.bad('INVALID_FILE', '文件为空');
  if (buf.length > MAX_IMAGE_BYTES) throw E.bad('FILE_TOO_LARGE', '单张图片不能超过 10MB', 413);
  const declared = extname(filename).toLowerCase();
  if (!(IMAGE_EXT_WHITELIST as readonly string[]).includes(declared)) {
    throw E.bad('INVALID_FILE_TYPE', '仅支持 jpg / jpeg / png / webp / gif 图片');
  }
  const real = sniffImageExt(buf);
  if (!real) throw E.bad('INVALID_FILE_TYPE', '文件内容不是有效的图片');
  const norm = declared === '.jpeg' ? '.jpg' : declared;
  if (norm !== real) throw E.bad('INVALID_FILE_TYPE', '文件扩展名与实际图片类型不一致');
  return { ext: real };
}
