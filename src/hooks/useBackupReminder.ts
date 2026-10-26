import { useCallback, useEffect, useState } from 'react';
import { checkBackupReminder, markBackedUp, type BackupReminder } from '../core/BackupService';

export interface UseBackupReminderResult {
  reminder?: BackupReminder;
  dismissed: boolean;
  dismiss: () => void;
  confirmBackedUp: () => Promise<void>;
  recheck: () => void;
}

/** 备份提醒：数据量超阈值或太久未备份时提示导出 */
export function useBackupReminder(): UseBackupReminderResult {
  const [reminder, setReminder] = useState<BackupReminder>();
  const [dismissed, setDismissed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    void checkBackupReminder().then((r) => {
      if (alive) setReminder(r);
    });
    return () => {
      alive = false;
    };
  }, [nonce]);

  const confirmBackedUp = useCallback(async () => {
    await markBackedUp();
    setDismissed(true);
    setNonce((n) => n + 1);
  }, []);

  return {
    reminder,
    dismissed,
    dismiss: () => setDismissed(true),
    confirmBackedUp,
    recheck: () => setNonce((n) => n + 1),
  };
}
