// 保存与放回 macOS 剪贴板的全部内容（specs/033 FR-3303）。由执行器保存而不是被测应用：应用被强制结束后仍能放回。
import { execFileSync } from 'node:child_process';

const SCRIPT = `
ObjC.import('AppKit');
function run([op, name]) {
  const pb = name ? $.NSPasteboard.pasteboardWithName(name) : $.NSPasteboard.generalPasteboard;
  if (op === 'read') {
    const out = [];
    const items = pb.pasteboardItems;
    for (let i = 0; i < (items.isNil() ? 0 : items.count); i++) {
      const item = items.objectAtIndex(i);
      const kept = {};
      for (let j = 0; j < item.types.count; j++) {
        const type = item.types.objectAtIndex(j);
        const data = item.dataForType(type);
        if (!data.isNil()) kept[type.js] = data.base64EncodedStringWithOptions(0).js;
      }
      out.push(kept);
    }
    return JSON.stringify(out);
  }
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const list = $.NSMutableArray.alloc.init;
  for (const kept of JSON.parse($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding).js)) {
    const item = $.NSPasteboardItem.alloc.init;
    for (const type in kept) item.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions(kept[type], 0), type);
    list.addObject(item);
  }
  pb.clearContents;
  if (list.count) pb.writeObjects(list);
  return '';
}`;
const call = (op, name, input = '') =>
  execFileSync('osascript', ['-l', 'JavaScript', '-e', SCRIPT, op, ...(name ? [name] : [])], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();

/** 剪贴板的保存与放回，可嵌套；name 只供测试使用另外的剪贴板 */
export function keeper(name) {
  const saved = [];
  const restoreAll = () => {
    if (!saved.length) return;
    call('write', name, saved[0]);
    saved.length = 0;
  };
  process.once('exit', restoreAll); // 执行器中途退出
  return {
    /** 保存全部内容并清空 */
    save() {
      saved.push(call('read', name));
      call('write', name, '[]');
    },
    restore() {
      if (saved.length) call('write', name, saved.at(-1));
      saved.pop();
    },
    restoreAll,
  };
}
