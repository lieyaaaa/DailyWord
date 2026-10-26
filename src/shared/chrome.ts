/** chrome API 的安全访问封装：在 vite dev（非插件环境）下静默降级，不抛异常 */

type MaybeChrome = typeof chrome | undefined;

export function getChrome(): MaybeChrome {
  return (globalThis as { chrome?: typeof chrome }).chrome;
}

export function getRuntime(): typeof chrome.runtime | undefined {
  return getChrome()?.runtime;
}

/** 把待复习数量同步给 Service Worker，用于渲染工具栏徽章 */
export function syncDueCount(count: number): void {
  try {
    void getRuntime()?.sendMessage?.({ type: 'SYNC_DUE_COUNT', count })?.catch?.(() => undefined);
  } catch {
    /* 非插件环境忽略 */
  }
}

/**
 * 申请 / 校验主机权限（在线词典与 LLM 需要）。
 * 必须由用户手势触发（点击按钮）才可能授权成功。
 */
export async function ensureHostPermissions(origins: string[]): Promise<boolean> {
  const permissions = getChrome()?.permissions;
  if (!permissions || origins.length === 0) return false;
  return new Promise<boolean>((resolve) => {
    permissions.contains({ origins }, (has) => {
      if (has) {
        resolve(true);
        return;
      }
      permissions.request({ origins }, (granted) => resolve(Boolean(granted)));
    });
  });
}

/** 向 Content Script / 页面广播的数量不多，统一走 runtime.sendMessage */
export function sendRuntimeMessage(message: unknown): Promise<unknown | undefined> {
  try {
    return Promise.resolve(getRuntime()?.sendMessage?.(message)).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

/** 打开全屏复习面板（Options 页） */
export function openOptionsPage(): void {
  try {
    getRuntime()?.openOptionsPage?.();
  } catch {
    /* 非插件环境忽略 */
  }
}
