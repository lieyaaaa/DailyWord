import type { DictionaryEntry } from './DictionaryService';
import { explainTerm, type LLMResult, type ExplainedTerm } from './LLMService';

/**
 * AI 兜底释义服务。
 *
 * 职责单一：把 LLM 的术语解释能力包装成「词典条目」的形状（DictionaryEntry），
 * 好让上层（WordService / UI）像消费本地词典一样消费它。
 *
 * 设计约束：
 *  - 不碰 Dexie，不碰 React，纯业务层；
 *  - 网络异常、超时、JSON 解析失败一律转成 LLMResult 的失败分支，不抛出；
 *  - 本文件只读Model，写库由 WordService.defineByAI 负责，保持分层清晰。
 */

/** 把 LLM 的解释结果转成 DictionaryEntry */
export function toDictionaryEntry(explained: ExplainedTerm): DictionaryEntry {
  return {
    word: explained.word,
    display: explained.display,
    phonetic: explained.phonetic,
    meanings: [
      {
        partOfSpeech: explained.partOfSpeech,
        definition: explained.definition,
      },
    ],
    example: explained.example,
    source: 'ai',
    origin: `LLM:${explained.model}`,
    phrase: /\s/.test(explained.word),
  };
}

/**
 * 查一个词条（单词或词组）的 AI 释义。
 * 只建模不入数据库——入由 WordService.defineByAI 完成。
 */
export async function lookupByAI(raw: string): Promise<LLMResult<{ entry: DictionaryEntry }>> {
  const term = raw.trim();
  if (!term) return { ok: false, code: 'PARSE', message: '请先输入词条' };

  const result = await explainTerm(term);
  if (!result.ok) return result;
  return { ok: true, data: { entry: toDictionaryEntry(result.data) } };
}
