// 判断能否清空数据、运行公开版（specs/033 US1-4）

/**
 * 是否为 GitHub 提供的一次性机器。只有这里可以清空 Inkmark 的数据、安装卸载、截取全屏。
 * 不看 `CI`：不少终端与编码工具会在本人的电脑上设置它
 */
export const isDisposable = (env) => env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted';
export const disposable = isDisposable(process.env);
