// 首批场景（specs/033 “首批场景”表），编号与该表一致。
import files from './files.mjs';
import recovery from './recovery.mjs';
import editing from './editing.mjs';
import blocks from './blocks.mjs';
import paste from './paste.mjs';
import workspace from './workspace.mjs';

export const scenarios = { ...files, ...recovery, ...editing, ...blocks, ...paste, ...workspace };
