# 复习间隔旁路对比（HS-8）

> 只读重放，**不改调度**。现有规则（`lib/mastery.mjs`，0/1/2/7/14 天）一个字符没动，今日复习照旧。这里只回答一个问题：如果把间隔换成 1/3/7/15/30 天，同一时刻的到期分布会怎么变。

- 数据：本机证据账本 **28 条**（接触 12 · 引导课作答 11 · 解释 3 · 复习 2），有证据或待确认建议的节点 **12 / 27**
- 截至：**2026-12-22**（账本里最新一条证据的时间；`--now` 可改）
- 复跑：`node scripts/review-curve-compare.mjs`（同样输入两次产物逐字相同）

## 一句话

在截至这一天，候选曲线把「现在就到期」的节点从 **8** 个变成 **4** 个，7 天内要复习的从 **9** 个变成 **8** 个；有排期的 9 个节点里，到期时间整体推后最少 1 天、中位 5 天、最多 8 天。

## 口径与假设

| 掌握状态 | 现有间隔（天） | 候选间隔（天） |
|---|---|---|
| 有误解待修复 | 0 | 1 |
| 证据不足 | 1 | 3 |
| 初步理解 | 2 | 7 |
| 基本掌握 | 7 | 15 |
| 可迁移 | 14 | 30 |

- 到期时间 = 最近一次计分证据的时间 + 该状态的间隔（与现有实现一致）；按 UTC 日分桶。
- 「接触」类证据不计分，不产生到期时间；「未接触」的节点无排期。

## 到期分布（截至这一天）

| | 已逾期 | 今天到期 | 7 天内到期 | 更晚 | 无排期 | 占比（有排期） |
|---|---|---|---|---|---|---|
| 现有 0/1/2/7/14 | 8 | 0 | 1 | 0 | 18 | 33% |
| 候选 1/3/7/15/30 | 3 | 1 | 4 | 1 | 18 | 33% |

## 未来 7 天每天到期数（第 0 天 = 截至那一天）

| | 第 0 天 | 第 1 天 | 第 2 天 | 第 3 天 | 第 4 天 | 第 5 天 | 第 6 天 |
|---|---|---|---|---|---|---|---|---|
| 现有 0/1/2/7/14 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 候选 1/3/7/15/30 | 1 | 0 | 0 | 0 | 4 | 0 | 0 |

## 逐节点（只列 id、状态与日期）

| 节点 | 状态 | 现有到期 | 候选到期 | 推后（天） |
|---|---|---|---|---|
| chem.ions.water_orientation | 初步理解 | 2026-12-21 | 2026-12-26 | 5 |
| chem.mixture.density_layering | 基本掌握 | 2026-12-28 | 2027-01-05 | 8 |
| chem.solubility.dispersion_vs_dissolution | 初步理解 | 2026-12-21 | 2026-12-26 | 5 |
| chem.solubility.dissolution | 证据不足 | — | — | — |
| chem.solubility.emulsification | 未接触 | — | — | — |
| hist.rome.causal_mechanism | 证据不足 | 2026-12-20 | 2026-12-22 | 2 |
| hist.rome.event_vs_structure | 证据不足 | — | — | — |
| hist.rome.evidence_interpretation | 未接触 | — | — | — |
| hist.rome.form_vs_power | 有误解待修复 | 2026-12-19 | 2026-12-20 | 1 |
| hist.rome.long_term_pressures | 证据不足 | — | — | — |
| hist.rome.timeline | 初步理解 | 2026-12-21 | 2026-12-26 | 5 |
| method.control_variables | 未接触 | — | — | — |
| method.evidence_explanation | 未接触 | — | — | — |
| method.model_representation | 未接触 | — | — | — |
| method.multi_factor | 未接触 | — | — | — |
| mis.chem.light_oil_not_dissolve | 未接触 | — | — | — |
| mis.chem.stirred_oil_dissolved | 未接触 | — | — | — |
| mis.hist.caesar_death_restores_republic | 未接触 | — | — | — |
| mis.hist.institutions_equal_republic | 有误解待修复 | — | — | — |
| mis.phy.distance_linear | 有误解待修复 | — | — | — |
| mis.phy.smaller_mass_less_force | 未接触 | — | — | — |
| phy.grav.distance_inverse_square | 有误解待修复 | 2026-12-19 | 2026-12-20 | 1 |
| phy.grav.interaction_pair | 初步理解 | 2026-12-21 | 2026-12-26 | 5 |
| phy.grav.joint_change | 有误解待修复 | 2026-12-19 | 2026-12-20 | 1 |
| phy.grav.mass_acceleration | 未接触 | — | — | — |
| phy.grav.mass_product | 未接触 | — | — | — |
| phy.grav.point_mass_model | 未接触 | — | — | — |

## 这份对比没有回答的

- 样本很小：28 条证据、12 个节点、一个学习者。分布数字随「截至」时间变，不能当成两种曲线谁更好的证据。
- 候选间隔与状态的对应是本报告的假设（按状态顺序一一对应），不是校准结果。
- 没有比较记忆保持率，也没有实现 FSRS。要不要换、换成什么，由主人拍板（`docs/改造计划-5.md` G2-6）。
