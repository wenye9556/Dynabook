// 课堂材料 r2。每张卡两条证据路径；只选取证方向，不给学生贴正误标签。
// H：docs/内容审计.md §5，Appian《内战记》4.7、4.19–20，Plutarch《Cicero》48，
// Suetonius《Divus Augustus》7、17，Dio 53.16–17。制度与因果为解释，拟写非引语。
// C：人教版九下第九单元课题1，内容审计 S7、S9、C-05/25/27。密度为思想实验。
// P：人教版物理必修第二册第七章。orbit.js：GM=r=1，v圆=1，ε=v²/2−1；忽略阻力、自转。
const pair = (zh,en)=>({zh,en});
function branch(pattern, name, evidence, task) { return {pattern,name,evidence,task}; }
function card(title, ask, a, b, reflect, hints) { return {title,ask,routes:{a,b},reflect,...(hints?{hints}:{})}; }
export const courses = {
  history:pair('凯撒之后，谁说了算？','Who held power after Caesar?'),
  chemistry:pair('油浮在上面，所以不溶？','Does floating mean insoluble?'),
  gravity:pair('绕行时，还在下落吗？','Still falling in orbit?')
};
export const sequence = {history:['H1','H2','H3','H4','H5'],chemistry:['C1','C2','C3','C4','C5'],gravity:['P1','P2','P3','P4','P5']};
const density = pair('思想实验：两液仍不互溶，只把相对密度从 0.92 改到 1.10。','Thought experiment: keep the liquids immiscible. Change relative density from 0.92 to 1.10.');
const time = pair('示意：不加乳化剂。搅动后的小油滴静置一段时间又聚成油层。','Model without emulsifier: small drops after stirring form a layer again on standing.');
const power = pair('史实：前 43 年，后三头同盟经立法获得五年非常权力。','Fact: in 43 BCE a law gave the Second Triumvirate extraordinary powers for five years.');
const form = pair('史实：元老院仍在。解释：前 27 年前后，实权进一步集中到屋大维手中。','Fact: the Senate survived. Interpretation: power was increasingly concentrated in Octavian around 27 BCE.');
export const cards = {
  H1:card(pair('划去凯撒','Cross out Caesar'),pair('前 44 年凯撒遇刺。第二天谁能让军队听令？写下猜想。','Caesar was killed in 44 BCE. Who could command the army the next day?'),
    branch(/恢复|复兴|元老院|马上|senate|restor|immediately/i,pair('旧秩序会回来','The old order returns'),power,pair('圈出你原句中最受次年事件挑战的词。','Circle the word most challenged by the following year.')),
    branch(/将领|强人|军阀|军队|general|strongman|army/i,pair('将领仍掌权','Generals retain power'),pair('一种解释：士兵可能依赖能兑现奖赏的将领。','One interpretation: soldiers may depend on a general who can provide rewards.'),pair('画出谁依赖谁，在箭头上写明原因。','Draw who depends on whom. Label the reason.')),
    pair('一个人的离场没有改变什么条件？','Which condition could survive his death?')),
  H2:card(pair('证人的边界','Limits of a witness'),pair('写一个想问西塞罗的问题。先别查答案。','Write a question for Cicero before consulting the evidence.'),
    branch(/表决|军|元老院|命令|制度|senate|law|order|army|vote/i,pair('问当时的制度','Institutions at the time'),pair('教学拟写，非史料原话：一纸决议，谁来执行？','Classroom dramatization, not a quotation: Who would enforce a decree?'),pair('标出这句话的性质，再写一种要查的原始材料。','Label the kind of text and name a primary source to seek.')),
    branch(/31|27|奥古斯都|海战|后来|actium|augustus|later/i,pair('问后来的事件','Later events'),pair('旁白 · 史实：西塞罗卒于前 43 年；亚克兴海战在前 31 年。','Narrator · facts: Cicero died in 43 BCE. Actium took place in 31 BCE.'),pair('在时间线上划出他不可能亲历的部分。','Mark the events he could not have witnessed.')),
    pair('为什么不能直接把课堂对白当作史料原话？','Why is classroom dialogue not a primary quotation?')),
  H3:card(pair('补上中间一环','Find the missing link'),pair('选土地或暴力，画一条通向权力变化的因果箭头，并标关键词。','Link land or violence to a shift of power. Label your arrow.'),
    branch(/土|田|老兵|奖赏|land|farm|veteran|reward/i,pair('土地与士兵','Land and soldiers'),pair('解释线索：退伍士兵期待土地；谁能帮他兑现？','Interpretive clue: veterans expected land. Who could deliver it?'),pair('在中间加一个人，写出他可能支持谁。','Insert an actor. Whom might they support?')),
    branch(/暴力|冲突|武力|violence|force|conflict/i,pair('暴力与协商','Violence and negotiation'),pair('解释线索：如果用武力替代协商，表决还有多少作用？','Interpretive clue: if force replaces debate, what can a vote achieve?'),pair('补上可能被削弱的一项程序。','Add one procedure that might be weakened.')),
    pair('给因果句加一个限制，避免说成必然。','Add a qualification so the outcome is not inevitable.')),
  H4:card(pair('用事件检验主张','Test a claim'),pair('哪件事能检验“共和恢复了”？写出你的判断依据。','Which event could test whether the Republic returned? Give your reason.'),
    branch(/元老院|形式|机构|senate|institution|form/i,pair('看机构是否还在','Institutional survival'),form,pair('分两栏写：留下了什么？谁主导决策？','Separate what survived from who led decisions.')),
    branch(/海战|战胜|胜利|31|actium|battle|victory/i,pair('看海战和胜负','A military victory'),power,pair('把前 43 年放在前 31 年旁。哪件事更早，为什么重要？','Place 43 and 31 BCE in order. Why does the earlier event matter?')),
    pair('写出这条证据不能单独证明的事。','What can this evidence not prove alone?')),
  H5:card(pair('为展柜写一句话','A museum caption'),pair('给另一班写展签：刺杀改变了什么？用一件事支持。','Write a caption: what changed after the assassination? Cite one event.'),
    branch(/必然|一定|唯一|只能|inevit|only|must/i,pair('强调必然性','An inevitable outcome'),pair('史实：前 27 年，屋大维获称奥古斯都。这是常用分期点。','Fact: Octavian received the title Augustus in 27 BCE, a conventional period boundary.'),pair('还能想出一个没有被这件事排除的可能吗？','Name a possibility not ruled out by that event.')),
    branch(/可能|部分|条件|未必|不一定|perhaps|partly|might|could/i,pair('有条件的解释','A qualified claim'),form,pair('暂时拿掉军队效忠的假设，哪条证据还可用？','Remove the military loyalty assumption. What evidence remains?')),
    pair('重写展签：一件事、一个解释、一个限定。','Revise: one fact, one interpretation, one limit.')),
  C1:card(pair('两杯静置之后','After standing'),pair('同温等量水，分别加入少量盐和食用油。画终态，写理由。','Add a little salt or oil to equal cups of water at the same temperature. Predict and explain.'),
    branch(/轻|密度|浮|light|density|float/i,pair('用轻重解释','Density as a reason'),density,pair('在右杯标出较重液体的位置和界面。','Mark the heavier liquid and its boundary on the right.')),
    branch(/搅|摇|混匀|stir|shake|mix/i,pair('用搅动解释','Stirring as a reason'),time,pair('画出刚搅完和静置后的油滴分布。','Draw the drops just after stirring and after standing.')),
    pair('分开写：我看见了什么？我推断了什么？','Separate your observation from your inference.')),
  C2:card(pair('第二个时刻','A second moment'),pair('不加乳化剂。刚搅完看不到油层，静置后呢？','No emulsifier. The oil layer vanishes during stirring. What happens later?'),
    branch(/溶了|溶解了|消失|看不见|dissolved|vanish|gone/i,pair('油似乎消失','Oil seems to vanish'),time,pair('圈一个小滴，画出它后来的去处。','Track a droplet to its later position.')),
    branch(/分层|聚|油层|layer|separat|merge/i,pair('油又分层','Oil separates again'),pair('对照：恒温、不蒸发，已完全溶解的少量盐静置后不再显出盐晶。','Control: a little dissolved salt stays in solution at constant temperature without evaporation.'),pair('对照盐杯，写出两杯随时间的差别。','Compare how the two cups change over time.')),
    pair('单看刚搅完的照片，什么还不能确定？','What can a single photo after stirring not establish?')),
  C3:card(pair('只换轻重','Vary density alone'),pair('假设仍不互溶。相对密度从 0.92 到 1.10，你预测什么会变？','Assume immiscibility. Relative density goes from 0.92 to 1.10. What changes?'),
    branch(/沉|底|溶了|sink|bottom|dissolves/i,pair('关注沉底','Focus on sinking'),density,pair('圈出两格里仍然存在的界面。','Mark the boundary that remains in both panels.')),
    branch(/分开|界面|不溶|不变|boundary|separate|unchanged|immiscible/i,pair('关注不变项','Focus on the invariant'),pair('思想实验：相对密度恰为 1.00，仍保持不互溶。','Thought experiment: relative density is exactly 1.00. The liquids remain immiscible.'),pair('标出不能再仅凭轻重确定的位置。','Which position can no longer be inferred from density alone?')),
    pair('分别写浮沉变没变、是否互溶变没变。','Describe position and miscibility separately.')),
  C4:card(pair('盐粒去哪儿了？','Where did the salt go?'),pair('少量盐完全溶解。画出你认为水中还有的东西，并加图例。','A little salt dissolves fully. Sketch what is in the water and label it.'),
    branch(/消失|没了|没有|不见|gone|nothing|disappear/i,pair('肉眼看不见','Invisible to the eye'),pair('放大示意：溶液中有分散的钠离子和氯离子，不按比例。','Magnified model: sodium and chloride ions are dispersed in solution. Not to scale.'),pair('在盐杯用两种符号标仍存在的粒子。','Use two symbols for the particles still in the salt solution.')),
    branch(/离子|粒子|Na|Cl|ion|particle/i,pair('用粒子表示','A particle model'),pair('对照示意：一个小油滴仍有独立边界，里面有许多分子。','Comparison: an oil droplet has a boundary and contains many molecules.'),pair('给盐杯和油杯各标一处分散单位。','Label the dispersed units in each cup.')),
    pair('用自己的话解释“看不见”和“不存在”的差别。','Explain how invisible differs from absent.')),
  C5:card(pair('换一杯洗涤剂','With detergent'),pair('加洗涤剂后，短时间不分层就足以判定溶解吗？给理由。','With detergent, does a short time without layers prove dissolution? Explain.'),
    branch(/透明|外观|看不|一样|不分层|clear|look|layer/i,pair('从外观判断','Appearance'),pair('乳化示意：没有整层油，放大仍能看到分散的小油滴。','Emulsion model: no continuous oil layer, but droplets remain.'),pair('圈出仅凭外观容易漏掉的东西。','Circle what appearance alone can miss.')),
    branch(/离子|分子|粒子|ion|molecule|particle/i,pair('从分散单位判断','Dispersed units'),pair('对照：少量糖在水中溶解，以糖分子分散。','Control: a little sugar dissolves as dispersed sugar molecules.'),pair('糖水能检验“必须有离子”这条规则吗？','How does sugar water test the rule “ions are required”?')),
    pair('留一句可用于新杯子的判据，注明它的局限。','Propose a test for another cup and state its limits.')),
  P1:card(pair('离开发射点','After launch'),pair('对照预测和虚线，写出你认为速度往哪里变。','Compare your prediction with the dashed path. How does velocity change?'),
    branch(/竖直|直落|垂直|vertical|straight down/i,pair('竖直掉落','Straight down'),pair('同一发射点，保留向右的初速度。','Keep the same rightward launch velocity.'),pair('标出最初一小段的水平位移。','Mark the horizontal displacement over the first short interval.')),
    branch(/弯|转|曲|bend|turn|curv/i,pair('路径弯曲','A curved path'),pair('在图上找发射点和地心。','Locate the launch point and Earth’s centre.'),pair('从发射点画出引力方向。','Draw the gravitational pull at launch.')),
    pair('写清初速度和后来运动方向的区别。','Distinguish initial velocity from later motion.'),
    [pair('先看最初一小段：水平方向有没有位移？','Look at the first short stretch: is there any horizontal displacement?'),pair('在发射点旁画一小段水平线，和虚线对照，再写速度往哪变。','Draw a short horizontal mark beside the launch point, compare it with the dashed path, then write which way velocity changes.')]),
  P2:card(pair('绕行的理由','Why orbit?'),pair('圆速水平发射。绕行时还受引力吗？写理由。','Launched at circular speed. Does gravity still act? Why?'),
    branch(/没有引力|无引力|no gravity/i,pair('没有引力','No gravity'),pair('同一位置、同一初速度，假设撤去引力。','Same position and velocity, without gravity.'),pair('同样出发，假如没有引力，请画出下一段。','Same launch, no gravity. Draw the next stretch.')),
    branch(/改变方向|gravity still/i,pair('引力仍在','Gravity still acts'),pair('沿同一圆轨道看两个位置。','Consider two points on this circular orbit.'),pair('在 A、B 两点各标一支速度箭头。','Draw a velocity arrow at each point, A and B.')),
    pair('对照你的图，写下坚持或修改原猜想的依据。','Use your sketch to justify keeping or changing your idea.'),
    [pair('如果撤去引力，物体会沿哪条线走？','If gravity were removed, which line would the object follow?'),pair('看 A、B 两点的速度方向：它们在同一条直线上吗？','Look at the velocity directions at A and B: do they lie on one straight line?')]),
  P3:card(pair('两支箭头','Name the arrows'),pair('在圆轨道 A 点分别画速度和引力，给箭头命名。','At A, draw and label velocity and gravity.'),
    branch(/速度|切线|velocity|tangent/i,pair('检查速度','Check velocity'),pair('只看 A 点前后很短的一段弧。','Examine a very short arc around A.'),pair('沿你标的速度移动一小步，标出预计的位置。','Step along your velocity arrow and mark the expected position.')),
    branch(/引力|地心|受力|gravity|force|centre|center/i,pair('检查引力','Check gravity'),pair('忽略其他力，地球是施力物体。','Ignore other forces. Earth exerts the pull.'),pair('从 B 点向施力物体的中心画箭头。','Draw an arrow from B towards the centre of the attracting body.')),
    pair('仅就匀速圆周运动，变的是速率还是方向？','In uniform circular motion, does speed or direction change?'),
    [pair('先看 A 点前后很短的一段弧：运动方向在变吗？','Examine a very short arc around A: is the direction of motion changing?'),pair('从 A 点向地心画一支箭头，再沿轨迹画一支箭头，比较它们的方向。','Draw one arrow from A towards Earth’s centre, another along the path, then compare their directions.')]),
  P4:card(pair('看不见就逃逸？','Beyond the frame'),pair('水平初速为圆速的 1.3 或 1.5 倍。离开画面能说明什么？','Launch at 1.3 or 1.5 times circular speed. What can leaving the frame prove?'),
    branch(/出屏|画面|看不见|视窗|screen|frame|view/i,pair('用视窗判断','The frame edge'),pair('模型截断：两条线都离开画面，1.3 倍仍受束缚，1.5 倍可逃逸。','Both paths leave the frame. At 1.3× the orbit is bound; at 1.5× it escapes.'),pair('圈出相同的画面现象，再标不同的物理结论。','Mark the shared visual effect and the different outcomes.')),
    branch(/引力|重力|gravity|pull/i,pair('用引力判断','Gravitational pull'),pair('同一发射半径，中心引力大小由质量与距离决定。','At the same launch radius gravity depends on masses and separation.'),pair('比较两次发射瞬间的引力，用箭头标方向。','Compare the gravitational pulls at launch. Mark their directions.')),
    pair('还需要什么条件才能判断逃逸？','What else do you need to decide escape?'),
    [pair('画面边缘和真实轨道是同一件事吗？','Is the edge of the frame the same thing as the real orbit?'),pair('比较 1.3 倍和 1.5 倍：离开画面前，它们的弯曲程度一样吗？','Compare 1.3× and 1.5×: before leaving the frame, do they bend the same way?')]),
  P5:card(pair('舱里的人','Inside the spacecraft'),pair('人看起来在舱内漂浮，能推出那里没有引力吗？','A person floats inside a spacecraft. Does that rule out gravity?'),
    branch(/没有|无引力|不受|no gravity|weightless/i,pair('认为引力消失','Gravity is absent'),pair('忽略其他力。对照同一发射点的撤力情形。','Ignore other forces. Compare with the same launch without gravity.'),pair('分别画出撤力路径和绕行路径。','Sketch the path with and without gravity.')),
    branch(/一起|共同|下落|相对|together|fall|relative/i,pair('关注共同下落','Falling together'),pair('理想化：人和舱很近，初速度相同，忽略潮汐差异。','Idealization: the person and craft start close with equal velocities. Neglect tidal differences.'),pair('标出下一刻人和舱的位置，比较相对距离。','Mark both next positions and compare their separation.')),
    pair('给同桌写一句：漂浮和引力为何可以并存？','Explain how floating and gravity can coexist.'),
    [pair('人和舱之间有没有相对运动？','Is there any relative motion between the person and the craft?'),pair('假设人和舱初速度相同、靠得很近：下一刻它们会一起往哪走？','Suppose the person and craft start close with equal velocity: where do both go next?')])
};
export const getCard = id=>typeof id==='string' && Object.hasOwn(cards,id) ? cards[id] : null;
export function classify(beat,value) {
  const card=getCard(beat);
  const s=value.trim();
  if(!card || !s || (beat!=='H2' && /[?？]|吗|是不是|^(why|how|does|is)\b/i.test(s))) return 'unclear';
  if (/不是|并非|并不|不代表|\b(not|never|isn’t|isn't)\b/i.test(s)) return 'unclear';
  const hits=Object.entries(card.routes).filter(([,route])=>route.pattern.test(s));
  return hits.length===1 ? hits[0][0] : 'unclear';
}
export function lessonBeats(spec) {
  if (spec?.scriptVersion==='stage' && spec.subject==='gravity') return ['P2','P2'];
  if (spec?.scriptVersion==='r2' && typeof spec.subject==='string' && Object.hasOwn(sequence,spec.subject)) return sequence[spec.subject];
  return null;
}
