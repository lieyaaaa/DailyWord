/**
 * 数据层实体定义。
 * 说明：所有实体均为「纯数据」，业务规则一律放在 src/core 下，UI 只消费这些类型。
 */

/** 单词的一条释义 */
export interface WordMeaning {
  /** 词性，如 n. / v. / adj. */
  partOfSpeech: string;
  /** 中文或英文释义 */
  definition: string;
}

/**
 * 词条来源：
 *  - manual     手动录入
 *  - import     文件导入
 *  - dictionary 本地/在线词典补全
 *  - web        网页划词抓取
 *  - ai         LLM 生成的释义
 */
export type WordSource = 'manual' | 'import' | 'dictionary' | 'web' | 'ai';

/**
 * 单词主表实体。
 * 既承载「词本双层结构」的两个维度：
 *  - dateTag：日期词本（录入当天 YYYY-MM-DD，自动生成）
 *  - tags   ：自定义词本（CET6 / 易错词 …）
 * 也承载 SM-2 调度所需的全部参数。
 */
export interface Word {
  /** 自增主键 */
  id?: number;
  /** 归一化词条（小写、去空格），用于查重与索引 */
  word: string;
  /** 用户录入时的原始显示形式 */
  display: string;
  /** 音标 */
  phonetic?: string;
  /** 释义列表 */
  meanings: WordMeaning[];
  /** 例句 */
  example?: string;
  /** 日期词本标签 YYYY-MM-DD */
  dateTag: string;
  /** 自定义词本标签 */
  tags: string[];
  source: WordSource;
  createdAt: number;
  updatedAt: number;

  /* ---------- SM-2 参数 ---------- */
  /** 连续答对次数（SM-2 的 n） */
  repetitions: number;
  /** 当前复习间隔（天） */
  interval: number;
  /** 难度因子 EF，下限 1.3 */
  easeFactor: number;
  /** 易错次数（quality < 3 累计） */
  lapses: number;
  /** 下次复习日期 YYYY-MM-DD。日内复习时是「今天」，精确时刻由 dueAt 决定 */
  nextReviewDate: string;
  /**
   * 下次复习的精确时间戳（毫秒）。仅学习阶段的日内复习（5 分钟 / 30 分钟 / 12 小时）使用：
   * nextReviewDate 索引保证当天能查到，dueAt <= now 才算真正到期。
   * 按天调度的词不写这个字段（当天零点起即到期，与旧版行为一致）。
   */
  dueAt?: number;
  /**
   * 调度阶段：learning（艾宾浩斯阶梯）| review（SM-2 膨胀）。
   * 可选是为了兼容 V3 之前的旧数据（旧引擎从第一次复习起就走天级膨胀）。
   */
  phase?: 'learning' | 'review';
  /** 上次复习时间戳 */
  lastReviewedAt?: number;
  /** 造句校验通过次数 */
  sentencePassCount: number;
}

/** SM-2 用户评分：0~5 */
export type ReviewQuality = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * 复习方式：
 *  - recall      ：回忆自评
 *  - sentence    ：本地规则造句（已降级为拼写检查，仅作兜底）
 *  - translation ：LLM 生成例句 + 用户中文翻译 + LLM 评分（人机协同）
 */
export type ReviewMode = 'recall' | 'sentence' | 'translation';

/** 复习流水表实体 */
export interface ReviewLog {
  id?: number;
  wordId: number;
  reviewedAt: number;
  quality: ReviewQuality;
  mode: ReviewMode;
  /** 复习前的间隔（天） */
  prevInterval: number;
  /** 复习后的间隔（天） */
  nextInterval: number;
  prevEaseFactor: number;
  nextEaseFactor: number;
  /** 本次复习后计算出的下次复习日期 YYYY-MM-DD */
  nextReviewDate: string;
  /** 造句模式下用户提交的内容（sentence 为英文句子，translation 模式为用户的中文翻译） */
  sentence?: string;
  /** 本地规则校验结果（sentence 模式） */
  sentencePassed?: boolean;
  /** LLM 评分（translation 模式，0~100） */
  llmScore?: number;
  /** LLM 点评建议（translation 模式） */
  llmComment?: string;
  /** 本次复习耗时（毫秒） */
  elapsedMs?: number;
}

/**
 * 网页划词抓取后暂存在 chrome.storage 的待收录条目。
 * 之所以不直接入库：MV3 的 Service Worker 环境里我们不使用 Dexie，
 * 由 Popup / Options 打开时统一消费落库。
 */
export interface PendingWord {
  word: string;
  /** 抓取时的页面地址，便于回溯语境 */
  url?: string;
  pageTitle?: string;
  capturedAt: number;
}

/** 新建单词时的入参（SM-2 参数由系统给出默认值） */
export type NewWordInput = Pick<Word, 'word' | 'dateTag'> &
  Partial<
    Pick<
      Word,
      | 'display'
      | 'phonetic'
      | 'meanings'
      | 'example'
      | 'tags'
      | 'source'
      | 'nextReviewDate'
      // 备份恢复：CSV/JSON 里带着复习进度，必须原样回填，
      // 否则「导出再导入」等于把用户的 SM-2 进度清零。
      | 'repetitions'
      | 'interval'
      | 'easeFactor'
      | 'lapses'
      | 'lastReviewedAt'
      | 'phase'
      | 'dueAt'
    >
  > & {
    /**
     * 备份文件中该词条在**旧库**里的 id。
     * 仅导入时使用，用于把复习流水重新挂到新 id 上（见 BackupService）。
     */
    legacyId?: number;
  };

/* ------------------------------------------------------------------ */
/*                          复习会话（Session）                         */
/* ------------------------------------------------------------------ */

/**
 * 复习队列的筛选条件。
 *
 * 之前只有「到期单词」一种来源，导致用户在词库里勾选了一堆词却无从复习，
 * 也造成「复习完一个就显示完成」的错觉。现在一次会话可以来自三种范围：
 *  - due       ：到期复习（默认，nextReviewDate <= today）
 *  - selection ：词库里显式勾选的单词 id（不受到期限制）
 *  - book      ：按多个日期词本 / 自定义词本联合复习
 */
export type ReviewScope = 'due' | 'selection' | 'book';

export interface ReviewFilter {
  scope: ReviewScope;
  /** 日期词本多选；空数组表示不限 */
  dateTags: string[];
  /** 自定义词本多选；空数组表示不限；多个之间为「任一命中」 */
  tags: string[];
  /** scope=selection 时的显式单词 id 列表，顺序即复习顺序 */
  wordIds: number[];
  /** scope=book 时是否只复习到期词 */
  dueOnly: boolean;
  /** 队列长度上限 */
  limit?: number;
}

/** 会话标签，用于复习面板顶部展示「正在复习什么」 */
export interface ReviewSessionLabel {
  scope: ReviewScope;
  title: string;
  detail: string;
}
