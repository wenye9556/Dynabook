// 共笔课 r3 作者化脚本（M3）：纯 JSON 数据，没有函数、正则对象或运行时依赖。
// 引擎在 course-engine.js；读义规则：每条路线一个大小写不敏感的正则源码字符串，命中恰好一条才走该路，否则 unclear。
// taskId 由引擎按 <拍号>_<a|b> 生成；前五拍的题面、路线、证据、任务、反思与 r2 卡片逐字段一致（见 test/course-engine.test.mjs 的对等检查）。
// 第六拍 H6 / C6 / P6 把本课判据迁移到新情形；新增拍的图用 art 描述符（kind: timeline | cups | boxes | orbit），前五拍沿用 lesson-art.js 的审定画法。
// 事实与边界：docs/内容审计.md §4/§5；历史拟写非原话、化学思想实验、物理归一化模型均沿用原口径。
export const specs = {
  "history": {
    "v": 3,
    "subject": "history",
    "scriptVersion": "r3",
    "title": {
      "zh": "凯撒之后，谁说了算？",
      "en": "Who held power after Caesar?"
    },
    "done": {
      "zh": "对照你最初的判断和最后写下的限定。仍有疑问也可以先收笔。",
      "en": "Compare your first claim with the limit you wrote last. It’s fine to leave questions open."
    },
    "nodeId": null,
    "beats": [
      {
        "id": "H1",
        "title": {
          "zh": "划去凯撒",
          "en": "Cross out Caesar"
        },
        "ask": {
          "zh": "前 44 年凯撒遇刺。第二天谁能让军队听令？写下猜想。",
          "en": "Caesar was killed in 44 BCE. Who could command the army the next day?"
        },
        "routes": {
          "a": {
            "pattern": "恢复|复兴|元老院|马上|senate|restor|immediately",
            "name": {
              "zh": "旧秩序会回来",
              "en": "The old order returns"
            },
            "evidence": {
              "zh": "史实：前 43 年，后三头同盟经立法获得五年非常权力。",
              "en": "Fact: in 43 BCE a law gave the Second Triumvirate extraordinary powers for five years."
            },
            "task": {
              "zh": "圈出你原句中最受次年事件挑战的词。",
              "en": "Circle the word most challenged by the following year."
            }
          },
          "b": {
            "pattern": "将领|强人|军阀|军队|general|strongman|army",
            "name": {
              "zh": "将领仍掌权",
              "en": "Generals retain power"
            },
            "evidence": {
              "zh": "一种解释：士兵可能依赖能兑现奖赏的将领。",
              "en": "One interpretation: soldiers may depend on a general who can provide rewards."
            },
            "task": {
              "zh": "画出谁依赖谁，在箭头上写明原因。",
              "en": "Draw who depends on whom. Label the reason."
            }
          }
        },
        "reflect": {
          "zh": "一个人的离场没有改变什么条件？",
          "en": "Which condition could survive his death?"
        },
        "hints": [
          {
            "zh": "先想：军队听谁的命令，靠的是职位，还是别的什么？",
            "en": "Think: what makes an army obey — a title, or something else?"
          },
          {
            "zh": "列出凯撒不在之后仍然存在的两个人和两个机构，再圈出哪一个能发军饷。",
            "en": "List two people and two institutions still present after Caesar; circle the one that can pay the soldiers."
          }
        ]
      },
      {
        "id": "H2",
        "title": {
          "zh": "证人的边界",
          "en": "Limits of a witness"
        },
        "ask": {
          "zh": "写一个想问西塞罗的问题。先别查答案。",
          "en": "Write a question for Cicero before consulting the evidence."
        },
        "allowQuestion": true,
        "routes": {
          "a": {
            "pattern": "表决|军|元老院|命令|制度|senate|law|order|army|vote",
            "name": {
              "zh": "问当时的制度",
              "en": "Institutions at the time"
            },
            "evidence": {
              "zh": "教学拟写，非史料原话：一纸决议，谁来执行？",
              "en": "Classroom dramatization, not a quotation: Who would enforce a decree?"
            },
            "task": {
              "zh": "标出这句话的性质，再写一种要查的原始材料。",
              "en": "Label the kind of text and name a primary source to seek."
            }
          },
          "b": {
            "pattern": "31|27|奥古斯都|海战|后来|actium|augustus|later",
            "name": {
              "zh": "问后来的事件",
              "en": "Later events"
            },
            "evidence": {
              "zh": "旁白 · 史实：西塞罗卒于前 43 年；亚克兴海战在前 31 年。",
              "en": "Narrator · facts: Cicero died in 43 BCE. Actium took place in 31 BCE."
            },
            "task": {
              "zh": "在时间线上划出他不可能亲历的部分。",
              "en": "Mark the events he could not have witnessed."
            }
          }
        },
        "reflect": {
          "zh": "为什么不能直接把课堂对白当作史料原话？",
          "en": "Why is classroom dialogue not a primary quotation?"
        },
        "hints": [
          {
            "zh": "先想：你想问的是当时的制度怎么运作，还是后来发生了什么？",
            "en": "First decide: are you asking how institutions worked then, or what happened later?"
          },
          {
            "zh": "先查西塞罗的生卒年：把你的问题分成“他能回答的”和“他不可能亲历的”两部分。",
            "en": "Check Cicero’s dates first: split your question into what he could answer and what he could not have lived to see."
          }
        ]
      },
      {
        "id": "H3",
        "title": {
          "zh": "补上中间一环",
          "en": "Find the missing link"
        },
        "ask": {
          "zh": "选土地或暴力，画一条通向权力变化的因果箭头，并标关键词。",
          "en": "Link land or violence to a shift of power. Label your arrow."
        },
        "routes": {
          "a": {
            "pattern": "土|田|老兵|奖赏|land|farm|veteran|reward",
            "name": {
              "zh": "土地与士兵",
              "en": "Land and soldiers"
            },
            "evidence": {
              "zh": "解释线索：退伍士兵期待土地；谁能帮他兑现？",
              "en": "Interpretive clue: veterans expected land. Who could deliver it?"
            },
            "task": {
              "zh": "在中间加一个人，写出他可能支持谁。",
              "en": "Insert an actor. Whom might they support?"
            }
          },
          "b": {
            "pattern": "暴力|冲突|武力|violence|force|conflict",
            "name": {
              "zh": "暴力与协商",
              "en": "Violence and negotiation"
            },
            "evidence": {
              "zh": "解释线索：如果用武力替代协商，表决还有多少作用？",
              "en": "Interpretive clue: if force replaces debate, what can a vote achieve?"
            },
            "task": {
              "zh": "补上可能被削弱的一项程序。",
              "en": "Add one procedure that might be weakened."
            }
          }
        },
        "reflect": {
          "zh": "给因果句加一个限制，避免说成必然。",
          "en": "Add a qualification so the outcome is not inevitable."
        },
        "hints": [
          {
            "zh": "箭头两端分别是谁？中间少了哪一类人？",
            "en": "Who sits at each end of the arrow, and which group is missing in between?"
          },
          {
            "zh": "如果连的是土地，想想退伍士兵想要什么、谁能兑现；如果连的是暴力，想想哪种协商会被削弱。",
            "en": "If you link land, think what veterans wanted and who could deliver it; if you link violence, think which negotiation would weaken."
          }
        ]
      },
      {
        "id": "H4",
        "title": {
          "zh": "用事件检验主张",
          "en": "Test a claim"
        },
        "ask": {
          "zh": "哪件事能检验“共和恢复了”？写出你的判断依据。",
          "en": "Which event could test whether the Republic returned? Give your reason."
        },
        "routes": {
          "a": {
            "pattern": "元老院|形式|机构|senate|institution|form",
            "name": {
              "zh": "看机构是否还在",
              "en": "Institutional survival"
            },
            "evidence": {
              "zh": "史实：元老院仍在。解释：前 27 年前后，实权进一步集中到屋大维手中。",
              "en": "Fact: the Senate survived. Interpretation: power was increasingly concentrated in Octavian around 27 BCE."
            },
            "task": {
              "zh": "分两栏写：留下了什么？谁主导决策？",
              "en": "Separate what survived from who led decisions."
            }
          },
          "b": {
            "pattern": "海战|战胜|胜利|31|actium|battle|victory",
            "name": {
              "zh": "看海战和胜负",
              "en": "A military victory"
            },
            "evidence": {
              "zh": "史实：前 43 年，后三头同盟经立法获得五年非常权力。",
              "en": "Fact: in 43 BCE a law gave the Second Triumvirate extraordinary powers for five years."
            },
            "task": {
              "zh": "把前 43 年放在前 31 年旁。哪件事更早，为什么重要？",
              "en": "Place 43 and 31 BCE in order. Why does the earlier event matter?"
            }
          }
        },
        "reflect": {
          "zh": "写出这条证据不能单独证明的事。",
          "en": "What can this evidence not prove alone?"
        },
        "hints": [
          {
            "zh": "先写下你认为“共和”最少要满足的一个条件。",
            "en": "First write one condition the Republic would have to meet."
          },
          {
            "zh": "把前 44 年和之后的一件事并排看：哪件事让“马上恢复”最难成立？",
            "en": "Set 44 BCE beside one later event: which event makes “immediate restoration” hardest to hold?"
          }
        ]
      },
      {
        "id": "H5",
        "title": {
          "zh": "为展柜写一句话",
          "en": "A museum caption"
        },
        "ask": {
          "zh": "给另一班写展签：刺杀改变了什么？用一件事支持。",
          "en": "Write a caption: what changed after the assassination? Cite one event."
        },
        "routes": {
          "a": {
            "pattern": "必然|一定|唯一|只能|inevit|only|must",
            "name": {
              "zh": "强调必然性",
              "en": "An inevitable outcome"
            },
            "evidence": {
              "zh": "史实：前 27 年，屋大维获称奥古斯都。这是常用分期点。",
              "en": "Fact: Octavian received the title Augustus in 27 BCE, a conventional period boundary."
            },
            "task": {
              "zh": "还能想出一个没有被这件事排除的可能吗？",
              "en": "Name a possibility not ruled out by that event."
            }
          },
          "b": {
            "pattern": "可能|部分|条件|未必|不一定|perhaps|partly|might|could",
            "name": {
              "zh": "有条件的解释",
              "en": "A qualified claim"
            },
            "evidence": {
              "zh": "史实：元老院仍在。解释：前 27 年前后，实权进一步集中到屋大维手中。",
              "en": "Fact: the Senate survived. Interpretation: power was increasingly concentrated in Octavian around 27 BCE."
            },
            "task": {
              "zh": "暂时拿掉军队效忠的假设，哪条证据还可用？",
              "en": "Remove the military loyalty assumption. What evidence remains?"
            }
          }
        },
        "reflect": {
          "zh": "重写展签：一件事、一个解释、一个限定。",
          "en": "Revise: one fact, one interpretation, one limit."
        },
        "hints": [
          {
            "zh": "你的展签里，哪一句是事实，哪一句是解释？",
            "en": "In your caption, which sentence is a fact and which is an interpretation?"
          },
          {
            "zh": "给解释加一个范围词（如“在这一条件下”），或补一条反例来检验它。",
            "en": "Add a scope word to your interpretation, or test it with one counterexample."
          }
        ]
      },
      {
        "id": "H6",
        "title": {
          "zh": "前 27 年是一夜之间吗？",
          "en": "Did the Republic end in a single night in 27 BCE?"
        },
        "ask": {
          "zh": "有同学说：“前 27 年屋大维获称奥古斯都，共和从此一夜结束。”你同意吗？用一件更早的事写你的理由。",
          "en": "A classmate says: “Octavian became Augustus in 27 BCE, so the Republic ended overnight.” Do you agree? Use one earlier event to give your reason."
        },
        "art": {
          "kind": "timeline",
          "dates": [
            44,
            43,
            31,
            27
          ]
        },
        "routes": {
          "a": {
            "pattern": "^(我)?同意|我同意|赞同|确实一夜|就是一夜|一夜之间结束|^i agree|\\bi agree\\b|\\bended overnight\\b|\\bsingle night\\b",
            "name": {
              "zh": "一夜之间",
              "en": "In a single night"
            },
            "evidence": {
              "zh": "史实：前 43 年，后三头同盟经立法获得五年非常权力；前 27 年屋大维获称奥古斯都。解释：分期是简写，不是一夜变完。",
              "en": "Fact: in 43 BCE a law gave the Second Triumvirate extraordinary powers for five years; in 27 BCE Octavian received the title Augustus. Interpretation: period labels are shorthand, not a single night."
            },
            "task": {
              "zh": "圈出前 43 年，标出它比前 27 年早多少年。",
              "en": "Circle 43 BCE and label how many years before 27 BCE it is."
            },
            "art": {
              "kind": "timeline",
              "dates": [
                44,
                43,
                31,
                27
              ]
            }
          },
          "b": {
            "pattern": "不同意|反对|未必|没有一夜|没有结束|更早|前 ?43|前 ?31|逐步|逐渐|过程|迹象|43 ?BCE|31 ?BCE|\\bdisagree\\b|\\bdon.t agree\\b|\\bgradual\\b|\\bearlier\\b|\\bprocess\\b|\\bprior\\b|\\bbefore\\b",
            "name": {
              "zh": "更早的迹象",
              "en": "Earlier signs"
            },
            "evidence": {
              "zh": "史实：前 43 年立法授予非常权力，前 31 年亚克兴海战。解释：把前 27 年当作起点是常用分期，不是制度一日完成。",
              "en": "Fact: 43 BCE brought extraordinary powers by law, and 31 BCE the battle of Actium. Interpretation: 27 BCE is a conventional period marker, not a one-day change."
            },
            "task": {
              "zh": "在前 27 年之前选一件事，写一句它怎样限制了“一夜结束”的说法。",
              "en": "Pick one event before 27 BCE and write how it limits the “single night” claim."
            },
            "art": {
              "kind": "timeline",
              "dates": [
                44,
                43,
                31
              ]
            }
          }
        },
        "reflect": {
          "zh": "用一件事、一个解释、一个限定，重写你对“一夜结束”的判断。",
          "en": "Use one event, one interpretation, and one limit to rewrite your claim about a single night."
        },
        "hints": [
          {
            "zh": "先找前 27 年之前还有哪一年发生过权力变化。",
            "en": "Look for a year before 27 BCE when power already shifted."
          },
          {
            "zh": "前 43 年比前 27 年早十六年：那一年已经发生了什么？",
            "en": "43 BCE is sixteen years before 27 BCE: what had already happened by then?"
          }
        ]
      }
    ]
  },
  "chemistry": {
    "v": 3,
    "subject": "chemistry",
    "scriptVersion": "r3",
    "title": {
      "zh": "油浮在上面，所以不溶？",
      "en": "Does floating mean insoluble?"
    },
    "done": {
      "zh": "对照你最初的理由和最后写下的判据。仍有疑问也可以先收笔。",
      "en": "Compare your first reason with the test you wrote last. It’s fine to leave questions open."
    },
    "nodeId": null,
    "beats": [
      {
        "id": "C1",
        "title": {
          "zh": "两杯静置之后",
          "en": "After standing"
        },
        "ask": {
          "zh": "同温等量水，分别加入少量盐和食用油。画终态，写理由。",
          "en": "Add a little salt or oil to equal cups of water at the same temperature. Predict and explain."
        },
        "routes": {
          "a": {
            "pattern": "轻|密度|浮|light|density|float",
            "name": {
              "zh": "用轻重解释",
              "en": "Density as a reason"
            },
            "evidence": {
              "zh": "思想实验：两液仍不互溶，只把相对密度从 0.92 改到 1.10。",
              "en": "Thought experiment: keep the liquids immiscible. Change relative density from 0.92 to 1.10."
            },
            "task": {
              "zh": "在右杯标出较重液体的位置和界面。",
              "en": "Mark the heavier liquid and its boundary on the right."
            }
          },
          "b": {
            "pattern": "搅|摇|混匀|stir|shake|mix",
            "name": {
              "zh": "用搅动解释",
              "en": "Stirring as a reason"
            },
            "evidence": {
              "zh": "示意：不加乳化剂。搅动后的小油滴静置一段时间又聚成油层。",
              "en": "Model without emulsifier: small drops after stirring form a layer again on standing."
            },
            "task": {
              "zh": "画出刚搅完和静置后的油滴分布。",
              "en": "Draw the drops just after stirring and after standing."
            }
          }
        },
        "reflect": {
          "zh": "分开写：我看见了什么？我推断了什么？",
          "en": "Separate your observation from your inference."
        },
        "hints": [
          {
            "zh": "先画你“看见”的，再写你“推断”的，两件事分开放。",
            "en": "Draw what you would see first; put what you infer in a separate place."
          },
          {
            "zh": "把“浮在上面”和“溶不溶”分别写成两句话，再看哪一句需要更多证据。",
            "en": "Write “floats on top” and “dissolved or not” as two separate sentences, then ask which needs more evidence."
          }
        ]
      },
      {
        "id": "C2",
        "title": {
          "zh": "第二个时刻",
          "en": "A second moment"
        },
        "ask": {
          "zh": "不加乳化剂。刚搅完看不到油层，静置后呢？",
          "en": "No emulsifier. The oil layer vanishes during stirring. What happens later?"
        },
        "routes": {
          "a": {
            "pattern": "溶了|溶解了|消失|看不见|dissolved|vanish|gone",
            "name": {
              "zh": "油似乎消失",
              "en": "Oil seems to vanish"
            },
            "evidence": {
              "zh": "示意：不加乳化剂。搅动后的小油滴静置一段时间又聚成油层。",
              "en": "Model without emulsifier: small drops after stirring form a layer again on standing."
            },
            "task": {
              "zh": "圈一个小滴，画出它后来的去处。",
              "en": "Track a droplet to its later position."
            }
          },
          "b": {
            "pattern": "分层|聚|油层|layer|separat|merge",
            "name": {
              "zh": "油又分层",
              "en": "Oil separates again"
            },
            "evidence": {
              "zh": "对照：恒温、不蒸发，已完全溶解的少量盐静置后不再显出盐晶。",
              "en": "Control: a little dissolved salt stays in solution at constant temperature without evaporation."
            },
            "task": {
              "zh": "对照盐杯，写出两杯随时间的差别。",
              "en": "Compare how the two cups change over time."
            }
          }
        },
        "reflect": {
          "zh": "单看刚搅完的照片，什么还不能确定？",
          "en": "What can a single photo after stirring not establish?"
        },
        "hints": [
          {
            "zh": "先画刚搅完那一刻，再想静置以后同一滴油会去哪。",
            "en": "Draw the moment just after stirring, then where the same droplet goes after standing."
          },
          {
            "zh": "同样条件放一杯盐水：它静置后会不会重新出现盐粒？",
            "en": "Put a salt cup under the same conditions: do salt grains reappear after standing?"
          }
        ]
      },
      {
        "id": "C3",
        "title": {
          "zh": "只换轻重",
          "en": "Vary density alone"
        },
        "ask": {
          "zh": "假设仍不互溶。相对密度从 0.92 到 1.10，你预测什么会变？",
          "en": "Assume immiscibility. Relative density goes from 0.92 to 1.10. What changes?"
        },
        "routes": {
          "a": {
            "pattern": "沉|底|溶了|sink|bottom|dissolves",
            "name": {
              "zh": "关注沉底",
              "en": "Focus on sinking"
            },
            "evidence": {
              "zh": "思想实验：两液仍不互溶，只把相对密度从 0.92 改到 1.10。",
              "en": "Thought experiment: keep the liquids immiscible. Change relative density from 0.92 to 1.10."
            },
            "task": {
              "zh": "圈出两格里仍然存在的界面。",
              "en": "Mark the boundary that remains in both panels."
            }
          },
          "b": {
            "pattern": "分开|界面|不溶|不变|boundary|separate|unchanged|immiscible",
            "name": {
              "zh": "关注不变项",
              "en": "Focus on the invariant"
            },
            "evidence": {
              "zh": "思想实验：相对密度恰为 1.00，仍保持不互溶。",
              "en": "Thought experiment: relative density is exactly 1.00. The liquids remain immiscible."
            },
            "task": {
              "zh": "标出不能再仅凭轻重确定的位置。",
              "en": "Which position can no longer be inferred from density alone?"
            }
          }
        },
        "reflect": {
          "zh": "分别写浮沉变没变、是否互溶变没变。",
          "en": "Describe position and miscibility separately."
        },
        "hints": [
          {
            "zh": "只改了密度，没有改“是否互溶”；先写哪一项可能不变。",
            "en": "Only density changed, not miscibility; write which item may stay the same."
          },
          {
            "zh": "在两格里都找出液体之间的界面，标出它们的位置有什么不同。",
            "en": "Find the boundary between the liquids in both panels and mark how its position differs."
          }
        ]
      },
      {
        "id": "C4",
        "title": {
          "zh": "盐粒去哪儿了？",
          "en": "Where did the salt go?"
        },
        "ask": {
          "zh": "少量盐完全溶解。画出你认为水中还有的东西，并加图例。",
          "en": "A little salt dissolves fully. Sketch what is in the water and label it."
        },
        "routes": {
          "a": {
            "pattern": "消失|没了|没有|不见|gone|nothing|disappear",
            "name": {
              "zh": "肉眼看不见",
              "en": "Invisible to the eye"
            },
            "evidence": {
              "zh": "放大示意：溶液中有分散的钠离子和氯离子，不按比例。",
              "en": "Magnified model: sodium and chloride ions are dispersed in solution. Not to scale."
            },
            "task": {
              "zh": "在盐杯用两种符号标仍存在的粒子。",
              "en": "Use two symbols for the particles still in the salt solution."
            }
          },
          "b": {
            "pattern": "离子|粒子|Na|Cl|ion|particle",
            "name": {
              "zh": "用粒子表示",
              "en": "A particle model"
            },
            "evidence": {
              "zh": "对照示意：一个小油滴仍有独立边界，里面有许多分子。",
              "en": "Comparison: an oil droplet has a boundary and contains many molecules."
            },
            "task": {
              "zh": "给盐杯和油杯各标一处分散单位。",
              "en": "Label the dispersed units in each cup."
            }
          }
        },
        "reflect": {
          "zh": "用自己的话解释“看不见”和“不存在”的差别。",
          "en": "Explain how invisible differs from absent."
        },
        "hints": [
          {
            "zh": "先问：看不见的盐，是“没有了”，还是“分散开了”？",
            "en": "First ask: is the invisible salt gone, or spread out?"
          },
          {
            "zh": "用两种不同的符号，分别画出盐水和油水里的分散单位，再在图例里说明各代表什么。",
            "en": "Use two different symbols for the dispersed units in salt water and oil water, and label what each symbol stands for."
          }
        ]
      },
      {
        "id": "C5",
        "title": {
          "zh": "换一杯洗涤剂",
          "en": "With detergent"
        },
        "ask": {
          "zh": "加洗涤剂后，短时间不分层就足以判定溶解吗？给理由。",
          "en": "With detergent, does a short time without layers prove dissolution? Explain."
        },
        "routes": {
          "a": {
            "pattern": "透明|外观|看不|一样|不分层|clear|look|layer",
            "name": {
              "zh": "从外观判断",
              "en": "Appearance"
            },
            "evidence": {
              "zh": "乳化示意：没有整层油，放大仍能看到分散的小油滴。",
              "en": "Emulsion model: no continuous oil layer, but droplets remain."
            },
            "task": {
              "zh": "圈出仅凭外观容易漏掉的东西。",
              "en": "Circle what appearance alone can miss."
            }
          },
          "b": {
            "pattern": "离子|分子|粒子|ion|molecule|particle",
            "name": {
              "zh": "从分散单位判断",
              "en": "Dispersed units"
            },
            "evidence": {
              "zh": "对照：少量糖在水中溶解，以糖分子分散。",
              "en": "Control: a little sugar dissolves as dispersed sugar molecules."
            },
            "task": {
              "zh": "糖水能检验“必须有离子”这条规则吗？",
              "en": "How does sugar water test the rule “ions are required”?"
            }
          }
        },
        "reflect": {
          "zh": "留一句可用于新杯子的判据，注明它的局限。",
          "en": "Propose a test for another cup and state its limits."
        },
        "hints": [
          {
            "zh": "先看“不分层”是外观，还是关于分散单位的证据。",
            "en": "First ask whether “no layer” is appearance or evidence about dispersed units."
          },
          {
            "zh": "放大后若仍能看到小油滴，你会把原来的哪句话改小一点？",
            "en": "If droplets are still visible when magnified, which claim would you narrow?"
          }
        ]
      },
      {
        "id": "C6",
        "title": {
          "zh": "看不见就是溶了吗？",
          "en": "Does invisible mean dissolved?"
        },
        "ask": {
          "zh": "等量同温水中分别加入少量蔗糖和食用油（不加乳化剂）。静置后哪一杯是溶液？写出你的判据。",
          "en": "Add a little sucrose and a little cooking oil to equal cups of water at the same temperature (no emulsifier). After standing, which cup is a solution? Write your criterion."
        },
        "art": {
          "kind": "cups",
          "left": {
            "name": {
              "zh": "加蔗糖",
              "en": "With sucrose"
            },
            "content": "none"
          },
          "right": {
            "name": {
              "zh": "加食用油",
              "en": "With cooking oil"
            },
            "content": "none"
          }
        },
        "routes": {
          "a": {
            "pattern": "透明|清澈|不分层|看起来|clear|looks?|appear|see through",
            "name": {
              "zh": "看外观",
              "en": "By appearance"
            },
            "evidence": {
              "zh": "观察：糖水均一透明，油水静置后分层。解释：外观只是线索——看不见溶质不等于溶解，还要看是否均一、稳定、以分子或离子分散。",
              "en": "Observation: sugar water is uniform and clear; oil and water separate on standing. Interpretation: appearance is only a clue — not seeing a solute does not mean it dissolved; check uniformity, stability, and dispersal as molecules or ions."
            },
            "task": {
              "zh": "在两杯旁各写一条看得见的证据，再补写一条外观无法说明的问题。",
              "en": "Write one visible clue beside each cup, then add one question appearance cannot answer."
            },
            "art": {
              "kind": "cups",
              "left": {
                "name": {
                  "zh": "加蔗糖",
                  "en": "With sucrose"
                },
                "content": "none"
              },
              "right": {
                "name": {
                  "zh": "加食用油",
                  "en": "With cooking oil"
                },
                "content": "none",
                "layer": 377
              }
            }
          },
          "b": {
            "pattern": "粒子|分子|离子|分散|均一|稳定|\\b(particles?|molecules?|ions?|dispers\\w*|uniform|stable)\\b",
            "name": {
              "zh": "看分散单位",
              "en": "By dispersed units"
            },
            "evidence": {
              "zh": "蔗糖在水中以糖分子分散，形成均一、稳定的溶液；油以独立小滴存在，静置后聚成油层，不是溶液。",
              "en": "Sugar disperses as sugar molecules, forming a uniform, stable solution; oil stays as separate droplets and gathers into a layer on standing, so it is not a solution."
            },
            "task": {
              "zh": "用两种不同的符号，分别画出糖水和油水里的分散单位。",
              "en": "Use two different symbols to draw the dispersed units in sugar water and in oil and water."
            },
            "art": {
              "kind": "cups",
              "left": {
                "name": {
                  "zh": "加蔗糖",
                  "en": "With sucrose"
                },
                "content": "fine"
              },
              "right": {
                "name": {
                  "zh": "加食用油",
                  "en": "With cooking oil"
                },
                "content": "none",
                "layer": 377
              }
            }
          }
        },
        "reflect": {
          "zh": "只用“看不看得见”作判据会漏掉什么？",
          "en": "What would a visibility-only criterion miss?"
        },
        "hints": [
          {
            "zh": "先看静置后的两杯：糖水里还看得到糖粒吗？油水里看到什么？",
            "en": "Look at both cups after standing: can you still see sugar grains in one? What do you see in the other?"
          },
          {
            "zh": "糖水里看不见糖粒，油水里看得到油层；再想想“看不见”能不能证明“溶解了”。",
            "en": "You cannot see sugar grains in sugar water, but you see a layer in oil and water; can “invisible” prove “dissolved”?"
          }
        ]
      }
    ]
  },
  "gravity": {
    "v": 3,
    "subject": "gravity",
    "scriptVersion": "r3",
    "title": {
      "zh": "绕行时，还在下落吗？",
      "en": "Still falling in orbit?"
    },
    "done": {
      "zh": "对照最初的理由和最后一笔。仍有疑问也可以先收笔。",
      "en": "Compare your first reason with your last mark. It’s fine to leave questions open."
    },
    "nodeId": "phy.grav.mass_acceleration",
    "beats": [
      {
        "id": "P1",
        "title": {
          "zh": "离开发射点",
          "en": "After launch"
        },
        "ask": {
          "zh": "对照预测和虚线，写出你认为速度往哪里变。",
          "en": "Compare your prediction with the dashed path. How does velocity change?"
        },
        "gate": "launch",
        "prompts": {
          "launch": {
            "zh": "从圆点向右画一支水平初速箭头。",
            "en": "Draw a horizontal velocity arrow to the right from the dot."
          },
          "predict": {
            "zh": "标出你猜的下一个位置，或画出路径。",
            "en": "Mark where it goes next, or sketch the path."
          }
        },
        "routes": {
          "a": {
            "pattern": "竖直|直落|垂直|vertical|straight down",
            "name": {
              "zh": "竖直掉落",
              "en": "Straight down"
            },
            "evidence": {
              "zh": "同一发射点，保留向右的初速度。",
              "en": "Keep the same rightward launch velocity."
            },
            "task": {
              "zh": "标出最初一小段的水平位移。",
              "en": "Mark the horizontal displacement over the first short interval."
            }
          },
          "b": {
            "pattern": "弯|转|曲|bend|turn|curv",
            "name": {
              "zh": "路径弯曲",
              "en": "A curved path"
            },
            "evidence": {
              "zh": "在图上找发射点和地心。",
              "en": "Locate the launch point and Earth’s centre."
            },
            "task": {
              "zh": "从发射点画出引力方向。",
              "en": "Draw the gravitational pull at launch."
            }
          }
        },
        "reflect": {
          "zh": "写清初速度和后来运动方向的区别。",
          "en": "Distinguish initial velocity from later motion."
        },
        "hints": [
          {
            "zh": "先看最初一小段：水平方向有没有位移？",
            "en": "Look at the first short stretch: is there any horizontal displacement?"
          },
          {
            "zh": "在发射点旁画一小段水平线，和虚线对照，再写速度往哪变。",
            "en": "Draw a short horizontal mark beside the launch point, compare it with the dashed path, then write which way velocity changes."
          }
        ]
      },
      {
        "id": "P2",
        "title": {
          "zh": "绕行的理由",
          "en": "Why orbit?"
        },
        "ask": {
          "zh": "圆速水平发射。绕行时还受引力吗？写理由。",
          "en": "Launched at circular speed. Does gravity still act? Why?"
        },
        "routes": {
          "a": {
            "pattern": "没有引力|无引力|no gravity",
            "name": {
              "zh": "没有引力",
              "en": "No gravity"
            },
            "evidence": {
              "zh": "同一位置、同一初速度，假设撤去引力。",
              "en": "Same position and velocity, without gravity."
            },
            "task": {
              "zh": "同样出发，假如没有引力，请画出下一段。",
              "en": "Same launch, no gravity. Draw the next stretch."
            }
          },
          "b": {
            "pattern": "改变方向|gravity still",
            "name": {
              "zh": "引力仍在",
              "en": "Gravity still acts"
            },
            "evidence": {
              "zh": "沿同一圆轨道看两个位置。",
              "en": "Consider two points on this circular orbit."
            },
            "task": {
              "zh": "在 A、B 两点各标一支速度箭头。",
              "en": "Draw a velocity arrow at each point, A and B."
            }
          }
        },
        "reflect": {
          "zh": "对照你的图，写下坚持或修改原猜想的依据。",
          "en": "Use your sketch to justify keeping or changing your idea."
        },
        "hints": [
          {
            "zh": "如果撤去引力，物体会沿哪条线走？",
            "en": "If gravity were removed, which line would the object follow?"
          },
          {
            "zh": "看 A、B 两点的速度方向：它们在同一条直线上吗？",
            "en": "Look at the velocity directions at A and B: do they lie on one straight line?"
          }
        ]
      },
      {
        "id": "P3",
        "title": {
          "zh": "两支箭头",
          "en": "Name the arrows"
        },
        "ask": {
          "zh": "在圆轨道 A 点分别画速度和引力，给箭头命名。",
          "en": "At A, draw and label velocity and gravity."
        },
        "routes": {
          "a": {
            "pattern": "速度|切线|velocity|tangent",
            "name": {
              "zh": "检查速度",
              "en": "Check velocity"
            },
            "evidence": {
              "zh": "只看 A 点前后很短的一段弧。",
              "en": "Examine a very short arc around A."
            },
            "task": {
              "zh": "沿你标的速度移动一小步，标出预计的位置。",
              "en": "Step along your velocity arrow and mark the expected position."
            }
          },
          "b": {
            "pattern": "引力|地心|受力|gravity|force|centre|center",
            "name": {
              "zh": "检查引力",
              "en": "Check gravity"
            },
            "evidence": {
              "zh": "忽略其他力，地球是施力物体。",
              "en": "Ignore other forces. Earth exerts the pull."
            },
            "task": {
              "zh": "从 B 点向施力物体的中心画箭头。",
              "en": "Draw an arrow from B towards the centre of the attracting body."
            }
          }
        },
        "reflect": {
          "zh": "仅就匀速圆周运动，变的是速率还是方向？",
          "en": "In uniform circular motion, does speed or direction change?"
        },
        "hints": [
          {
            "zh": "先看 A 点前后很短的一段弧：运动方向在变吗？",
            "en": "Examine a very short arc around A: is the direction of motion changing?"
          },
          {
            "zh": "从 A 点向地心画一支箭头，再沿轨迹画一支箭头，比较它们的方向。",
            "en": "Draw one arrow from A towards Earth’s centre, another along the path, then compare their directions."
          }
        ]
      },
      {
        "id": "P4",
        "title": {
          "zh": "看不见就逃逸？",
          "en": "Beyond the frame"
        },
        "ask": {
          "zh": "水平初速为圆速的 1.3 或 1.5 倍。离开画面能说明什么？",
          "en": "Launch at 1.3 or 1.5 times circular speed. What can leaving the frame prove?"
        },
        "routes": {
          "a": {
            "pattern": "出屏|画面|看不见|视窗|screen|frame|view",
            "name": {
              "zh": "用视窗判断",
              "en": "The frame edge"
            },
            "evidence": {
              "zh": "模型截断：两条线都离开画面，1.3 倍仍受束缚，1.5 倍可逃逸。",
              "en": "Both paths leave the frame. At 1.3× the orbit is bound; at 1.5× it escapes."
            },
            "task": {
              "zh": "圈出相同的画面现象，再标不同的物理结论。",
              "en": "Mark the shared visual effect and the different outcomes."
            }
          },
          "b": {
            "pattern": "引力|重力|gravity|pull",
            "name": {
              "zh": "用引力判断",
              "en": "Gravitational pull"
            },
            "evidence": {
              "zh": "同一发射半径，中心引力大小由质量与距离决定。",
              "en": "At the same launch radius gravity depends on masses and separation."
            },
            "task": {
              "zh": "比较两次发射瞬间的引力，用箭头标方向。",
              "en": "Compare the gravitational pulls at launch. Mark their directions."
            }
          }
        },
        "reflect": {
          "zh": "还需要什么条件才能判断逃逸？",
          "en": "What else do you need to decide escape?"
        },
        "hints": [
          {
            "zh": "画面边缘和真实轨道是同一件事吗？",
            "en": "Is the edge of the frame the same thing as the real orbit?"
          },
          {
            "zh": "比较 1.3 倍和 1.5 倍：离开画面前，它们的弯曲程度一样吗？",
            "en": "Compare 1.3× and 1.5×: before leaving the frame, do they bend the same way?"
          }
        ]
      },
      {
        "id": "P5",
        "title": {
          "zh": "舱里的人",
          "en": "Inside the spacecraft"
        },
        "ask": {
          "zh": "人看起来在舱内漂浮，能推出那里没有引力吗？",
          "en": "A person floats inside a spacecraft. Does that rule out gravity?"
        },
        "routes": {
          "a": {
            "pattern": "没有|无引力|不受|no gravity|weightless",
            "name": {
              "zh": "认为引力消失",
              "en": "Gravity is absent"
            },
            "evidence": {
              "zh": "忽略其他力。对照同一发射点的撤力情形。",
              "en": "Ignore other forces. Compare with the same launch without gravity."
            },
            "task": {
              "zh": "分别画出撤力路径和绕行路径。",
              "en": "Sketch the path with and without gravity."
            }
          },
          "b": {
            "pattern": "一起|共同|下落|相对|together|fall|relative",
            "name": {
              "zh": "关注共同下落",
              "en": "Falling together"
            },
            "evidence": {
              "zh": "理想化：人和舱很近，初速度相同，忽略潮汐差异。",
              "en": "Idealization: the person and craft start close with equal velocities. Neglect tidal differences."
            },
            "task": {
              "zh": "标出下一刻人和舱的位置，比较相对距离。",
              "en": "Mark both next positions and compare their separation."
            }
          }
        },
        "reflect": {
          "zh": "给同桌写一句：漂浮和引力为何可以并存？",
          "en": "Explain how floating and gravity can coexist."
        },
        "hints": [
          {
            "zh": "人和舱之间有没有相对运动？",
            "en": "Is there any relative motion between the person and the craft?"
          },
          {
            "zh": "假设人和舱初速度相同、靠得很近：下一刻它们会一起往哪走？",
            "en": "Suppose the person and craft start close with equal velocity: where do both go next?"
          }
        ]
      },
      {
        "id": "P6",
        "title": {
          "zh": "苹果与月亮",
          "en": "Apple and Moon"
        },
        "ask": {
          "zh": "苹果落地，月亮绕行。它们是同一种下落吗？写你的判断和一条理由。",
          "en": "An apple falls; the Moon orbits. Are they the same kind of falling? Give your judgement and one reason."
        },
        "art": {
          "kind": "orbit"
        },
        "routes": {
          "a": {
            "pattern": "同一种|同样是|同样下落|都是下落|都在下落|都掉|same fall|same kind|both fall|both falling",
            "name": {
              "zh": "同一种下落",
              "en": "The same fall"
            },
            "evidence": {
              "zh": "解释：两者都受地球引力。月球有很大的切向初速，落向地球的同时不断绕过地球，所以一直没有落到地面。",
              "en": "Explanation: both feel Earth’s gravity. With a large tangential speed the Moon keeps falling toward Earth while passing around it, so it never lands."
            },
            "task": {
              "zh": "在月亮旁画一支指向地球的箭头，再沿轨道画一支箭头。",
              "en": "Draw an arrow from the Moon towards Earth, then one along its orbit."
            }
          },
          "b": {
            "pattern": "不同|不一样|不会掉|不掉|两种|different|stays up|doesn.t fall|no gravity",
            "name": {
              "zh": "两种不同的运动",
              "en": "Two different motions"
            },
            "evidence": {
              "zh": "解释：苹果初速近似为零，直接落向地面；月球有很大的切向初速，同样受引力却不断“错过”地球。",
              "en": "Explanation: the apple starts with almost no speed and falls straight down; the Moon has a large tangential speed and keeps “missing” Earth while still feeling gravity."
            },
            "task": {
              "zh": "给月亮补一支切向初速箭头，再写它和苹果初速的差别。",
              "en": "Add a tangential velocity arrow to the Moon, then note how its initial speed differs from the apple’s."
            }
          }
        },
        "reflect": {
          "zh": "用初速度（有无切向初速）解释：同样受引力，为什么苹果落地、月亮绕行。",
          "en": "Use the initial velocity (whether it has a tangential component) to explain why the apple lands and the Moon orbits under the same gravity."
        },
        "hints": [
          {
            "zh": "先想苹果刚离开树枝时的速度是多少。",
            "en": "Start with the apple’s speed right as it leaves the branch."
          },
          {
            "zh": "如果月亮没有切向初速，它下一刻会往哪走？",
            "en": "If the Moon had no tangential speed, where would it go next?"
          }
        ]
      }
    ]
  }
};
