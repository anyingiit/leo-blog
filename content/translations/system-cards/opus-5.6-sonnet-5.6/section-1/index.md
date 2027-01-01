---
title: "1 引言"
weight: 3
pages: [11, 14]
description: "Claude Opus 5.6 与 Sonnet 5.6 系统卡中文译本 · 1 引言（非官方，AI 翻译）"
---
Claude Opus 5.6 和 Claude Sonnet 5.6 是 Anthropic 推出的新的大语言模型，以全面开放的方式发布，并在三个高风险的两用领域配备了安全防护措施：化学与生物（第 2.3 节）；网络安全，包括密码分析（第 1.5 节和第 3.2 节）；以及支持前沿 AI 开发的一小类能力（第 1.5 节）。

在本系统卡中，我们报告七个领域的一系列部署前评估结果：[负责任扩展政策（Responsible Scaling Policy）](https://www.anthropic.com/responsible-scaling-policy)评估、网络安全、安全防护与无害性、智能体安全、对齐、模型福祉（model welfare）以及能力。

### 1.1 训练数据与过程

Opus 5.6 和 Sonnet 5.6 的训练使用了一套专有的混合数据，包括：来自互联网的公开可用信息；公共和私有数据集；反馈或错误报告中包含的用户数据，或用户明确许可用于训练的用户数据；以及其他来源，例如由其他模型生成的合成数据。在整个训练过程中，我们使用了多种数据清洗和过滤方法，包括去重和分类。

我们使用名为 ClaudeBot 的通用网络爬虫从公开网站获取训练数据。该爬虫的设计遵循有关 robots.txt 指令的行业标准最佳实践，网站运营者使用这些指令来表明是否允许抓取其网站内容。它并非为访问受密码保护的页面或需要登录或 CAPTCHA 验证的页面而设计。我们会对所使用的训练数据进行尽职调查。该爬虫以透明的方式运行：网站运营者可以轻松识别它何时抓取了自己的网页，并可以向我们表明自己的偏好。

在预训练之后，每个模型都经过了大量的后训练和微调，使其成为行为符合 [Claude 宪法（constitution）](https://www.anthropic.com/constitution)中所述价值观的助手。

Claude 支持多种语言，通常会以与用户输入相同的语言作出回应。输出质量因语言而异。两个模型都只输出文本。它们可以编写代码，包括由浏览器或其他渲染器显示为图像的 SVG 或 HTML 等格式，但模型本身生成的是文本，而不是图像或音频文件。

Opus 5.6 和 Sonnet 5.6 的知识截止日期为 2026 年 10 月。

{{< s1-page 11 >}}

### 1.2 众包工作者

Anthropic 与数据工作平台合作，聘请工作者通过偏好选择、安全评估和对抗性测试来帮助改进我们的模型。Anthropic 只与符合以下条件的平台合作：认同我们关于向工作者提供公平且合乎道德的报酬的理念，并承诺无论身处何地都采取安全的工作场所做法，遵循我们采购合同中详细规定的众包工作者福祉标准。

### 1.3 使用政策与支持

Anthropic 的[使用政策（Usage Policy）](https://www.anthropic.com/legal/aup)详细说明了我们模型的禁止用途，以及我们对高风险场景和其他特定场景下使用的要求。

对于受适用监管制度约束的模型，我们已在[前沿合规框架（Frontier Compliance Framework）](https://trust.anthropic.com/resources?s=u0v3axvddg70fujf93ra7&name=anthropic-frontier-compliance-framework)（FCF）中将我们履行此类法规义务的方式正式化。FCF 记录了我们当前针对各关键风险类别进行系统性风险评估和缓解的技术与组织规程。它是我们应对适用监管制度的合规框架，这些制度包括加利福尼亚州的《前沿人工智能透明度法案》（Transparency in Frontier AI Act，SB 53），以及《欧盟人工智能法案》（EU AI Act）的通用人工智能行为准则（General-Purpose AI Code of Practice）。

Anthropic Ireland, Limited 是 Anthropic 通用人工智能模型在欧洲经济区（European Economic Area）的提供者。

如需联系 Anthropic，请访问我们的[支持页面](https://support.claude.com/en/)。

### 1.4 模型评估

在训练过程中的不同时间点，我们会为模型保存不同的“快照”。除另有说明外，本系统卡中的评估均在 Opus 5.6 和 Sonnet 5.6 最终发布的快照上运行。

### 1.5 安全防护措施

为防范网络安全滥用，我们在部署 Opus 5.6 和 Sonnet 5.6 时配备了分类器，其执行的政策与 Claude Opus 5.5 上的分类器相同。在实践中，这些分类器目前也会拦截大多数防御性安全工作，不过这类工作可以通过我们的[网络安全验证计划（Cyber Verification Program）](https://support.claude.com/en/articles/14604842-real-time-cyber-safeguards-on-claude-opus-and-sonnet)解除拦截。安全的代码开发（包括查找并修复代码中的缺陷）是允许的。被这些分类器拦截的请求会被转交给较早的模型（即“回退”（fallback））。Opus 5.6 回退到 Claude Opus 4.8，Sonnet 5.6 回退到 Claude Sonnet 5。我们在第 3.2 节进一步介绍我们的网络安全分类器。

{{< s1-page 12 >}}

我们扩大了密码分析分类器的拦截政策，使其超出我们用于 [Opus 5.5 和 Claude Fable 5.2](https://claude.com/changelog/cyber-safeguards-cryptanalysis) 的政策范围。新的分类器经常会拦截密码学、数论、复杂性理论和量子算法方面的研究，有时也会拦截代数几何和组合数学等领域的研究。拦截范围还可能延伸到支撑现代密码学的其他领域的部分子集。我们预计这些分类器会拦截这些领域中的一些良性使用，并希望随着时间推移缩小分类器的范围。

为应对化学与生物风险，Opus 5.6 和 Sonnet 5.6 都配备了拦截两用生物学研究的分类器。Sonnet 5.6 是首个配备这一安全防护措施的 Sonnet 模型。当这些分类器拦截某个请求时，Opus 5.6 回退到 Claude Opus 5，Sonnet 5.6 回退到 Claude Sonnet 5.5。各组织可以申请加入我们的生命科学验证计划（Life Sciences Verification Program），以便将这些模型用于生物学研究（第 2.3.5.1 节）。

在我们的消费者版和 Team 版套餐中，两个模型还配备了分类器，用于拦截在以下三个领域中寻求帮助创建或编辑有害图像的请求：成人内容、未经同意的私密影像和儿童安全。被这些分类器拦截的请求不会转交给回退模型。正如第 1.1 节所解释的，Opus 5.6 和 Sonnet 5.6 不直接生成图像文件，但它们可以编写由浏览器或其他渲染器显示为图像的代码，例如 SVG 或 HTML。

为防御蒸馏，我们会拦截试图提取 Claude 受保护推理的请求。Opus 5.6 和 Sonnet 5.6 还实施了[保留思考（preserved thinking）](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking)，它限制了模型较早的推理在后续请求中可以如何被重复使用。

正如我们在 [2026 年 12 月 AI 研发风险更新（AI R&D Risk Update）](https://www.anthropic.com/dec-2026-aird-risk-update)第 3.1 节中所讨论的，我们对加快 AI 开发步伐的风险感到担忧，包括威胁行为者可能利用我们的模型来加速其自身 AI 进展的可能性。与 Fable 5.2 一样，我们调整了 Opus 5.6 和 Sonnet 5.6 的训练，以限制那些可能最直接加速 AI 开发的研究能力的提升。这些能力包括大语言模型（LLM）研究和加速器核函数优化。这些训练调整限制了模型在这些领域所掌握的知识，而没有显著影响其其他能力。

{{< s1-page 13 >}}

我们还部署了安全防护措施，用于拦截与开发前沿 LLM 相关的一小类领域中的请求。与此前的模型一样，Opus 5.6 和 Sonnet 5.6 的安全防护措施都会拦截在某些非标准机器学习（ML）加速器上进行的核函数开发。对于 Opus 5.6，我们还会拦截预训练研究。这些安全防护措施应当不会影响绝大多数通用编程或传统 AI 与 ML 研发。当请求被拦截时，Opus 5.6 回退到 Opus 5.5，Sonnet 5.6 回退到 Sonnet 5。

上述回退行为适用于我们的第一方产品，以及（对于已选择启用的开发者）我们的 API。通过其他平台和提供商访问我们的模型时，回退行为可能有所不同。我们所有的拦截型安全防护措施都会明确表明请求已被拦截，并且不会暗中改变模型的回应。

### 1.6 外部测试

Opus 5.6 和 Sonnet 5.6 的大多数评估由 Anthropic 内部运行。不过，我们感谢多家外部测试方对模型开展评估并与我们分享其结果。它们的具体贡献在本系统卡的相关章节中介绍。
