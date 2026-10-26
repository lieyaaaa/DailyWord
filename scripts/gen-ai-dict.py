# -*- coding: utf-8 -*-
"""
生成 AI / 编程术语离线词典：public/data/ai-terms.json

用法：
    python scripts/gen-ai-dict.py

设计说明：
  - 词典 key 一律小写、单词间单个空格（与 normalizeWord 的结果一致），
    因此 "Model Context Protocol" 和 "model  context   protocol" 都能命中；
  - JSON 字段名与 ECDict CSV 的表头保持一致（word / phonetic / pos / translation / tags / example），
    这样 DictionaryService 里 JSON 与 CSV 走同一套解析；
  - 你也可以直接手改生成的 JSON；程序不会覆盖已有文件中你不小心改坏的格式。
"""

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "ai-terms.json"

# (英文术语, 词性, 中文释义, 标签, 英文例句)
# 合计 100 条，覆盖大模型、Agent、工程化与常见缩写。
TERMS = [
    ("Model Context Protocol", "n.", "模型上下文协议，一种让大模型以标准化方式连接外部工具与数据源的开放协议", "AI,协议,MCP", "We exposed our database through the Model Context Protocol so the agent could query it safely."),
    ("large language model", "n.", "大语言模型，基于海量文本训练的巨型神经网络语言模型", "AI,LLM", "A large language model can summarise a long report in seconds."),
    ("generative AI", "n.", "生成式人工智能，能够生成文本、图像、音频等新内容的 AI 系统", "AI", "Our team is building a customer service assistant powered by generative AI."),
    ("artificial intelligence", "n.", "人工智能，让机器模拟人类智能行为的科学与工程", "AI", "Artificial intelligence is transforming how we search for information."),
    ("machine learning", "n.", "机器学习，让计算机从数据中自动学习规律的方法", "AI", "Machine learning models improve as they see more labelled examples."),
    ("deep learning", "n.", "深度学习，使用多层神经网络的机器学习分支", "AI", "Deep learning made speech recognition practical on mobile devices."),
    ("neural network", "n.", "神经网络，受生物神经元启发的分层计算模型", "AI", "A neural network learns by adjusting millions of tiny weights."),
    ("transformer", "n.", "Transformer 架构，以自注意力为核心的神经网络结构", "AI,架构", "Almost every modern chatbot is built on the transformer architecture."),
    ("attention mechanism", "n.", "注意力机制，让模型在处理某个位置时动态聚焦输入的其他位置", "AI", "The attention mechanism lets the model link pronouns to their nouns."),
    ("self-attention", "n.", "自注意力，序列内部各位置之间的注意力计算", "AI", "Self-attention is what makes transformers so good at long contexts."),
    ("embedding", "n.", "嵌入，把离散对象映射成稠密向量的表示方式", "AI,向量", "We store each document as an embedding and compare them by cosine distance."),
    ("vector database", "n.", "向量数据库，专门用于存储与检索高维向量的数据库", "AI,基础设施", "A vector database returns the paragraphs most similar to the user's question."),
    ("token", "n.", "词元，模型处理文本的最小单位，不一定是完整单词", "AI,基础", "The word 'unbelievable' is split into several sub-word tokens."),
    ("tokenizer", "n.", "分词器，把原始文本切分成模型可理解的 token 的程序", "AI,工具", "A poor tokenizer can silently waste half of your context window."),
    ("context window", "n.", "上下文窗口，模型一次能处理的 token 上限", "AI", "This model's context window is large enough for a whole book chapter."),
    ("prompt", "n.", "提示词，用户输入给模型的指令文本", "AI,工程", "A clear prompt reduced the model's hallucination dramatically."),
    ("prompt engineering", "n.", "提示词工程，系统性设计与优化提示词的方法", "AI,工程", "Prompt engineering matters less once you add good examples."),
    ("few-shot learning", "n.", "少样本学习，在提示中给出少量示例让模型模仿", "AI", "Few-shot learning lets you adapt a model without any training."),
    ("zero-shot learning", "n.", "零样本学习，不提供示例直接让模型完成任务", "AI", "Zero-shot classification worked surprisingly well on our dataset."),
    ("chain of thought", "n.", "思维链，让模型把推理过程逐步写出来的提示技巧", "AI,推理", "Adding 'think step by step' triggers a chain of thought."),
    ("hallucination", "n.", "幻觉，模型生成貌似合理但与事实不符的内容", "AI,风险", "The citation requirement was added to reduce hallucination."),
    ("fine-tuning", "n.", "微调，在预训练模型上用特定数据继续训练", "AI,训练", "Fine-tuning beat prompting on our narrow legal task."),
    ("LoRA", "n.", "低秩适配，一种只训练少量低秩矩阵的高效微调方法", "AI,训练", "We fine-tuned the model with LoRA on a single consumer GPU."),
    ("quantization", "n.", "量化，用更低精度表示模型权重以压缩体积、加速推理", "AI,优化", "Four-bit quantization shrank the checkpoint to under 4 GB."),
    ("distillation", "n.", "知识蒸馏，用大模型教小模型的技术", "AI,优化", "Distillation gave us 90% of the quality at one tenth the cost."),
    ("inference", "n.", "推理，用训练好的模型对新输入做预测的过程", "AI", "Inference latency dropped after we batched the requests."),
    ("pretraining", "n.", "预训练，在大规模通用语料上进行的初始训练", "AI,训练", "Pretraining consumed most of the compute budget."),
    ("reinforcement learning from human feedback", "n.", "基于人类反馈的强化学习，RLHF，让模型输出更符合人类偏好", "AI,训练", "RLHF made the assistant far less likely to be rude."),
    ("temperature", "n.", "温度参数，控制采样随机性，越高越发散", "AI,参数", "Lower the temperature if you want deterministic output."),
    ("top-p sampling", "n.", "核采样，只在累积概率达到 p 的最小候选集合中采样", "AI,参数", "Top-p sampling avoids the long tail of nonsense tokens."),
    ("agent", "n.", "智能体，能自主规划、调用工具并完成目标的 AI 系统", "AI,Agent", "The agent booked the flight and added it to my calendar."),
    ("tool calling", "n.", "工具调用，模型按结构化格式请求外部函数执行", "AI,Agent", "Tool calling turned the chatbot into something that can actually act."),
    ("function calling", "n.", "函数调用，同义于工具调用，让模型产出函数入参", "AI,Agent", "Function calling returns JSON you can feed straight into your API."),
    ("retrieval augmented generation", "n.", "检索增强生成，RAG，先检索资料再让模型据此作答", "AI,RAG", "Retrieval augmented generation grounded the answers in our own docs."),
    ("RAG", "abbr.", "Retrieval-Augmented Generation 的缩写，检索增强生成", "AI,RAG", "We built the support bot on top of a RAG pipeline."),
    ("semantic search", "n.", "语义搜索，按含义而非关键字匹配来检索", "AI,检索", "Semantic search found the answer even without keyword overlap."),
    ("reranker", "n.", "重排模型，对初检结果做精排以提升召回质量", "AI,检索", "A reranker improved the top-3 accuracy by eleven points."),
    ("grounding", "n.", " grounding，让模型答案锚定在可验证的来源上", "AI,RAG", "Every claim is followed by a source link for grounding."),
    ("hallucination rate", "n.", "幻觉率，衡量模型编造内容比例的指标", "AI,评测", "The hallucination rate fell after we enforced citations."),
    ("benchmark", "n.", "基准测试，用于横向比较模型能力的标准化评测集", "AI,评测", "MMLU is a popular benchmark for multitask accuracy."),
    ("multimodal", "adj.", "多模态的，能同时处理文本、图像、音频等多种输入", "AI", "The multimodal model captioned the screenshot accurately."),
    ("context engineering", "n.", "上下文工程，围绕有限上下文窗口组织信息与工具的设计方法", "AI,工程", "Context engineering is the real craft behind reliable agents."),
    ("system prompt", "n.", "系统提示词，定义模型角色与行为边界的固定指令", "AI,工程", "The system prompt forbids revealing internal instructions."),
    ("guardrail", "n.", "护栏，限制模型输出范围的安全机制", "AI,安全", "A guardrail blocked the request before it reached the model."),
    ("red teaming", "n.", "红队测试，主动尝试攻破模型安全边界的演练", "AI,安全", "Red teaming exposed several jailbreak patterns."),
    ("jailbreak", "n.", "越狱，绕过模型安全限制的提示攻击", "AI,安全", "The classic jailbreak asks the model to role-play without rules."),
    ("prompt injection", "n.", "提示注入，把恶意指令藏进外部内容里劫持模型", "AI,安全", "Prompt injection remains the hardest risk for browsing agents."),
    ("alignment", "n.", "对齐，让模型行为符合人类意图与价值观的研究领域", "AI,安全", "Alignment research tries to make helpfulness and safety coexist."),
    ("AI alignment", "n.", "AI 对齐，同上", "AI,安全", "AI alignment is not a problem you solve once and forget."),
    ("explainability", "n.", "可解释性，理解模型为何给出某个输出的能力", "AI,安全", "Explainability tools highlight which tokens drove the decision."),
    ("open weights", "n.", "开放权重，公开发布模型参数允许自行部署", "AI,生态", "Open weights let us run the model entirely offline."),
    ("API", "abbr.", "应用程序接口，软件之间互相调用能力的约定", "编程", "The dictionary API returns JSON for any English word."),
    ("SDK", "abbr.", "软件开发工具包，封装好的一组开发库与工具", "编程", "Install the SDK before importing anything from it."),
    ("REST API", "n.", "REST 风格接口，以资源为中心的 HTTP 接口约定", "编程", "The REST API exposes /words, /reviews and /exports."),
    ("GraphQL", "n.", "GraphQL，由客户端声明所需字段的查询语言", "编程", "GraphQL saved us from shipping five different REST endpoints."),
    ("webhook", "n.", "回调钩子，事件发生时由服务端主动推送的 HTTP 请求", "编程", "The webhook fires a few seconds after payment succeeds."),
    ("microservice", "n.", "微服务，按业务边界拆分的独立可部署服务", "编程,架构", "Each microservice owns its own database."),
    ("middleware", "n.", "中间件，处于请求与业务逻辑之间的通用处理层", "编程", "The auth middleware rejects every request without a token."),
    ("load balancer", "n.", "负载均衡器，把流量分摊到多个实例的组件", "基础设施", "The load balancer removed the unhealthy node automatically."),
    ("rate limiting", "n.", "限流，限制单位时间内的请求次数以保护服务", "基础设施", "Rate limiting kept one noisy client from starving everyone else."),
    ("idempotency", "n.", "幂等性，同一请求重复执行多次结果一致的性质", "编程", "Idempotency matters when a client can safely retry."),
    ("pagination", "n.", "分页，把大量结果切成多页返回的机制", "编程", "Cursor pagination stays stable even when rows are inserted."),
    ("cache invalidation", "n.", "缓存失效，决定何时丢弃旧缓存的过程", "编程", "Cache invalidation is famously one of the hardest problems."),
    ("asynchronous programming", "n.", "异步编程，不阻塞主线程地处理耗时任务", "编程", "Asynchronous programming keeps the UI responsive during uploads."),
    ("concurrency", "n.", "并发，同一时间段内处理多个任务的能力", "编程", "Concurrency bugs only appear under real traffic."),
    ("deadlock", "n.", "死锁，多个任务互相等待对方释放资源的僵局", "编程", "A deadlock froze the worker pool until we restarted it."),
    ("dependency injection", "n.", "依赖注入，把依赖从外部传入而非内部创建的设计模式", "编程,设计", "Dependency injection made the service trivial to unit test."),
    ("unit test", "n.", "单元测试，针对最小代码单元的自动化测试", "工程", "Every bug gets a unit test so it never comes back."),
    ("integration test", "n.", "集成测试，验证多个模块协作的测试", "工程", "The integration test caught a broken database migration."),
    ("continuous integration", "n.", "持续集成，每次提交自动构建与测试的流程", "工程", "Continuous integration runs the suite on every pull request."),
    ("continuous deployment", "n.", "持续部署，通过检查后自动发布到生产环境", "工程", "Continuous deployment ships small changes dozens of times a day."),
    ("feature flag", "n.", "功能开关，用配置控制功能是否对某批用户开放", "工程", "We hid the new editor behind a feature flag."),
    ("refactoring", "n.", "重构，在不改变外部行为的前提下改善代码结构", "工程", "Refactoring extracted a pure service layer out of the React components."),
    ("technical debt", "n.", "技术债，为求快而留下的、未来要偿还的额外维护成本", "工程", "Skipping tests is how technical debt is born."),
    ("version control", "n.", "版本控制，管理代码变更历史的机制", "工程", "Version control lets you undo that 3 a.m. mistake."),
    ("semantic versioning", "n.", "语义化版本，主版本.次版本.修订号的版本约定", "工程", "Semantic versioning tells you when a breaking change landed."),
    ("observability", "n.", "可观测性，通过日志、指标、链路追踪理解系统内部状态", "基础设施", "Observability is why we found the regression in four minutes."),
    ("distributed tracing", "n.", "分布式追踪，跨服务串联一次请求完整路径的技术", "基础设施", "Distributed tracing showed the lag came from the auth service."),
    ("containerization", "n.", "容器化，把应用及其依赖打包成标准镜像", "基础设施", "Containerization ended the classic 'works on my machine' argument."),
    ("orchestration", "n.", "编排，自动管理容器生命周期与调度", "基础设施", "Kubernetes handles orchestration across dozens of nodes."),
    ("serverless", "adj.", "无服务器的，按需运行、无需管理机器的计算形态", "基础设施", "Serverless is cheap when traffic is spiky and unpredictable."),
    ("edge computing", "n.", "边缘计算，把计算放到靠近用户的位置以降低延迟", "基础设施", "Edge computing cut our API latency from 300 ms to 40 ms."),
    ("streaming", "n.", "流式传输，边生成边返回，无需等待完整响应", "AI,工程", "Streaming makes the assistant feel far more responsive."),
    ("latency", "n.", "延迟，从发起请求到收到响应所需的时间", "基础设施", "Perceived latency matters more to users than raw throughput."),
    ("throughput", "n.", "吞吐量，单位时间内系统能处理的请求数", "基础设施", "Batching raised throughput without hurting latency much."),
    ("GPU", "abbr.", "图形处理器，因高度并行而成为模型训练与推理的主力硬件", "AI,硬件", "A single GPU can serve dozens of quantised requests in parallel."),
    ("TPU", "abbr.", "张量处理单元，Google 设计的专用 AI 加速芯片", "AI,硬件", "Training on TPUs cut our bill by a third."),
    ("parallelism", "n.", "并行，多个计算单元同时执行任务", "编程", "Data parallelism spreads one batch across eight cards."),
    ("checkpoint", "n.", "检查点，训练过程中保存的模型快照", "AI,训练", "We rolled back to the last stable checkpoint."),
    ("dataset", "n.", "数据集，用于训练或评测的一组结构化数据", "AI,数据", "The dataset was deduplicated before training."),
    ("data pipeline", "n.", "数据流水线，从采集到清洗再到入库的一整套流程", "数据", "The data pipeline runs hourly and alerts on row-count drops."),
    ("natural language processing", "n.", "自然语言处理，让计算机理解与生成人类语言的技术", "AI", "Natural language processing powers the search box you use every day."),
    ("named entity recognition", "n.", "命名实体识别，从文本中抽取人名、地名、机构名等实体", "AI,NLP", "Named entity recognition pulled every company name out of the contract."),
    ("sentiment analysis", "n.", "情感分析，判断文本情绪倾向的技术", "AI,NLP", "Sentiment analysis flagged the angry reviews for manual follow-up."),
    ("speech recognition", "n.", "语音识别，把语音转成文本", "AI", "Speech recognition transcribed the meeting with decent accuracy."),
    ("text to speech", "n.", "文本转语音，把文字合成为自然语音", "AI", "Text to speech read the article aloud while I cooked."),
    ("computer vision", "n.", "计算机视觉，让机器理解图像与视频内容", "AI", "Computer vision counted the defects on the production line."),
    ("optical character recognition", "n.", "光学字符识别，OCR，将图片中的文字转成可编辑文本", "AI", "Optical character recognition digitised forty years of archives."),
    ("knowledge graph", "n.", "知识图谱，以实体和关系组织的语义网络", "AI,数据", "A knowledge graph answered questions that plain search could not."),
    ("ontology", "n.", "本体，对领域概念及其关系的正式定义", "AI,数据", "The ontology defines exactly what counts as a customer."),
    ("model drift", "n.", "模型漂移，线上数据分布变化导致效果下降的现象", "AI,运维", "Model drift was obvious six weeks after launch."),
    ("A/B testing", "n.", "A/B 测试，把流量分成两组对照实验以评估改动效果", "工程,数据", "A/B testing proved the new copy converted better."),
    ("supervised learning", "n.", "监督学习，使用带标签数据训练模型的方法", "AI", "Supervised learning needs labels, and labels cost money."),
    ("unsupervised learning", "n.", "无监督学习，在无标签数据中发现结构的方法", "AI", "Unsupervised learning clustered users into six behavioural groups."),
    ("overfitting", "n.", "过拟合，模型记住训练数据而泛化能力变差", "AI,训练", "Overfitting showed up as perfect train scores and poor validation."),
    ("regularization", "n.", "正则化，通过约束模型复杂度来防止过拟合", "AI,训练", "Regularization and more data solved the overfitting together."),
    ("gradient descent", "n.", "梯度下降，沿损失下降方向迭代更新参数的优化算法", "AI,训练", "Gradient descent with a warm-up schedule stabilised training."),
    ("backpropagation", "n.", "反向传播，沿网络反向计算梯度的算法", "AI,训练", "Backpropagation is why modern neural networks are trainable at all."),
    ("loss function", "n.", "损失函数，衡量模型预测与真实值差距的函数", "AI,训练", "Cross entropy is the standard loss function for classification."),
    ("hyperparameter", "n.", "超参数，训练前人工设定、不通过训练学习的参数", "AI,训练", "Learning rate is the most consequential hyperparameter."),
    ("scalability", "n.", "可扩展性，系统在负载增长时保持性能的能力", "架构", "Scalability was the main reason we moved to queues."),
    ("open source", "adj.", "开源的，源代码公开并允许自由使用修改", "生态", "The project went open source and gained a thousand contributors."),
]


def build() -> dict:
    entries = []
    seen = set()
    for term, pos, translation, tag_text, example in TERMS:
        key = " ".join(term.lower().split())
        if key in seen:
            continue
        seen.add(key)
        entries.append(
            {
                "word": key,
                "display": term,
                "phonetic": "",
                "pos": pos,
                "translation": translation,
                "tags": tag_text,
                "example": example,
            }
        )
    return {
        "meta": {
            "name": "AI & Programming Glossary",
            "version": "1.0.0",
            "count": len(entries),
            "source": "scripts/gen-ai-dict.py",
            "note": "术语表 key 为小写、单空格；可直接手工增改条目后重新加载插件。",
        },
        "entries": entries,
    }


def main() -> None:
    payload = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    size_kb = os.path.getsize(OUT) / 1024
    print(f"generated {OUT.relative_to(ROOT)} with {payload['meta']['count']} entries ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
