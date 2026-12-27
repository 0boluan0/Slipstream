# Changelog

## 1.5.0-preview.40 · 源码预览

- 阅读卡片用浅金色标出刚查的词句。重复出现的词、带公式的短语和中文选区按位置区分，保留原来的复制方式。
- 查词时可从译文临时回到原文。关掉释义时恢复之前的视图。小窗定位后可回到释义，读者手动调整的尺寸优先。
- 短词的释义、用法、原文依据和提问放在一起。展开时按内容调整卡片，已存解释和本文定义继续标注来源。
- 首页手写入口可以预览框选范围。小窗给快捷键和处理去向留出空间。修复了在输入法选字和长按回车时可能误触提交快捷键的问题。

## 1.5.0-preview.39 · 源码预览

- Apple 芯片 Mac 可选装 Uni-MuMER 手写公式增强包，优先转写单条公式。混排笔记继续由图文包识别。
- 保留已安装的 GLM-OCR。两个增强包同时存在时，可在「手写识别」中选择下次使用的首稿模型。不会后台下载或自动清除旧包。
- 新模型与已有模型共用一个按需启动的本机运行程序，切换时先退出上一个进程。下载与启动分别校验文件。
- 刚从设置返回就框选，取消后可以接着编辑原来的草稿。已显示的译文和范围核对提示也不会再被晚到的旧进度覆盖。
- 只在选中的位置采用推荐的术语标签，防止把前文同一个词的另一种意思存入新卡。既有卡片保持原样。

## 1.5.0-preview.38 · 已合入下一版

- 在手写图文里直接校正能定位的符号，按原稿位置区分重复字母。可以跨公式预览多处改动，一起应用或撤销。点击原来带下划线的公式仍可框选重认。
- 独立算式和手写图文都支持给简单上下标补上或去掉负号。两稿比较仍会逐个核对字母和大小写。
- 应用后滚到改过的符号。压缩矮窗口里的空白，为原图、截断提醒和确认按钮留出空间。
- 本机印刷公式识别会根据可用处理器数量调整并行度，最多使用四个推理线程。

## 1.5.0-preview.37 · 源码预览

- 在 Apple 芯片 Mac 上，macOS 14 及以上自动启用更快的本机印刷公式识别。模型、选区和原有核对方式保持不变。
- 保留旧系统和 Intel Mac 所用的运行库。按系统及架构筛选随包原生文件，在打包时检查运行库版本、加载文件、许可信息和程序目录范围。

## 1.5.0-preview.36 · 源码预览

- 单词卡的「讲解词义」可以再次点击收起。解释下方不再重复单词标题，长解释可以展开并滚动。已调整过大小的窗口保留读者选择的尺寸。
- 查一个词时，其他选区留下的待选定义仍能从「本文速查」打开，卡片上不再提示整理整段符号。
- 修改手写稿时为提示和确认操作留出空间。修复很小的窗口中底栏盖住原稿的问题。

## 1.5.0-preview.35 · 源码预览

- 在手写图文中单独核对公式时，如果标签和算式在同一行，卡片会尝试圈出算式并放大。建议范围可微调、重画或恢复。手框和键盘选择保留。
- 原图边缘的调节手柄可以完整显示。缩短对照窗口时，替换和保留原稿仍能直接操作。
- 两稿中某个英文字母出现次数和上下标层次相同、原稿大小写一致时，可预览沿用原稿大小写。只在读者确认后替换该式，回到草稿可以撤销。

## 1.5.0-preview.34 · 源码预览

- 单词和部分短语在卡片上直接显示中英文。支持选词、追问、切换对照和字号调整。截图时可点「连句子一起框」，手动重选或按 Esc 取消。
- 本机模型用同一次翻译请求给出独立词条的译法，需要时附另一种常见含义。含比较或条件等结构的片段继续按正文处理。
- 「讲解词义」只把缺少上下文的独立词条标为通用解释，不会把这个词本身当作定义依据。另查完整句子仍可按原文选词。词义与解释可能不完整。

## 1.5.0-preview.33 · 源码预览

- 手写核对时按住原图，笔画在原位放大 2.5 倍。拖动查看附近细节，松开还原。不会打断正在修改的符号，也不需要重新识别。按住空格配合方向键也可查看。
- 两份图文草稿只差一个能分辨的符号时，把差异直接写在选择按钮上。支持比较简单字母的撇号个数。
- 在本机图片阅读里，标题后只跟一条完整关系式时，部分选区可以直接保留式子并翻译标题，减少重复改写与重试。需要提取本文定义时仍使用完整原文。
- 修正恢复测试在窗口已经关闭后继续等待已退出窗口回复的问题。

## 1.5.0-preview.32 · 源码预览

- 手写笔记中的公式可以在同一张卡里单独重认。装好公式增强包后，点公式、框好范围，再对比笔迹和两次转写。选定后只替换当前一处，支持撤销。
- 图文草稿可按需再读一次缩小的原图。比较两稿的文字和公式，标出不同处。按 Esc 放弃未提交的手动校正，回到草稿。
- 窄窗口给长式留出更多宽度。比较时可左右移动超出窗口的式子。
- 修复快速拖框时按下和松开之间误报中断的问题。失焦、移出和取消仍会放弃未完成的选区。
- 笔记卡按笔迹和排版后的总行高调整初始大小。读者手动调整后保持自己的窗口尺寸。

## 1.5.0-preview.31 · 源码预览

- 手写公式里可以连续点改多个符号，预览后一起应用或取消。支持单字母的帽号、波浪线、箭头等标记，分式中部分相邻字母也可以调整为上下标。
- 从首页框选后把键盘交给新卡，取消时还给发起窗口。图片识别进行中仍可回首页输入，上一张完成时不会再次隐藏首页。
- 图片模式把框选的像素直接交给卡片，省去框选工具写入和回读选区临时文件。Apple Vision 路径仍按需使用临时文件。

## 1.5.0-preview.30 · 源码预览

- 首页突出截图入口、实际快捷键和选区示例，手写包就绪后可直接选「手写公式」或「手写图文」。
- 从首页另开框选后，草稿保留原有选区和滚动位置。框选启动失败时，可按原来的方式重试。
- 短词释义展开时多留一行空间，让下方操作更容易够到。

## 1.5.0-preview.29 · 源码预览

- 在卡片原文里按住 ⌥ 或 Alt 点击一个英文词。可以先看下划线选中了哪一次出现，读完释义按 Esc 返回。
- 阅读工具收在一行，字号和多张切换各有入口。短词解释把词义放在原词旁，较长解释有更多空间。手动调整过的窗口保留原尺寸。
- 框选途中丢失鼠标控制时提醒重新拖框，保留已选的阅读方式。

## 1.5.0-preview.28 · 源码预览

- Apple 芯片 Mac 新增可选的手写公式增强包。按 2 读单条手写公式，按 3 读手写图文。已有手写包可以继续单独使用。
- 读者可以用另一套本机模型核对同一张图。对照中可以修改、停止或确认。第二稿不会替换当前稿。
- 范数符号和简单居中矩阵里的字符也可以点选修改。问一条简单算式的分子或分母时，能从原式直接核对的部分会被标出。

## 1.5.0-preview.27 · 源码预览

- 在手写公式里点一个字，就能打开符号表。70 个常用符号可以用鼠标或键盘选，先预览、再应用，也能撤销。
- 能直接改积分、求和、连乘、并集和交集。两稿有标出的差异时，可以跳到第一处核对。
- 调整小窗口中笔迹与公式的比例，给分母选框留出空间。

## 1.5.0-preview.26 · 源码预览

- 文字分段显示。等待时能看原文、先划选，已经翻好的段落可以先问。
- Mac 本机阅读在查询文字时按需加载。第一次切到图片可能多等几秒，读图后查文字能复用正在运行的模型。手写识别仍使用单独的本机包。
- 卡片能显示本机校验、启动和换任务的状态。启动途中关闭最后一张等候卡，会停止这次启动。

## 1.5.0-preview.25 · 源码预览

- 阅读卡片给短句和回答留出更多空间。按段查看英文对照，直接提问时先显示输入框，提交后再展开。大字号和窄窗口下也能滚动到追问和关闭按钮。
- 在 Mac 本机阅读中，直接询问一条简单英文条件句时，可以按原文核对推断方向。分句翻译里有可疑的数字、时刻或条件时，保留英文供核对。
- 行内公式和紧随的标点一起换行。单独选中公式复制，仍能拿到原本的 LaTeX。
- Mac 内存紧张时，即使没收到系统通知，也会在模型闲置时检查压力，提前释放本机模型。

## 1.5.0-preview.24 · 源码预览

- 更新首次使用和阅读首页，以划词示例说明截图后能查到什么。小窗留出更多输入空间，拖入图片、尝试示例和返回阅读时保留原有操作。
- 阅读设置顶部显示处理方式和未保存状态。安装本机阅读包后，可直接前往手写设置。
- 导入图片和在卡片原图上重选时，可以平移选框、拖边角和用键盘逐像素调整。原图上的位置随键盘操作更新，放大后可跟随正在调整的角。
- 修正多张图片一起拖入时可能只预览第一张的问题。预览里也可用数字键选择已经启用的手写模式。

## 1.5.0-preview.23 · 源码预览

- 选区工具栏可按 2 直读手写公式、按 3 读手写图文。按 1 回到常规。仅在已启用本机手写识别的 Mac 上提供。
- 支持在独立公式中定位分子、分母、部分上下标和根号内的符号。在小矩阵中查看行列位置。单列小数可以预览分列并撤销。
- 提问时尽量同时显示原图和当前公式。本机阅读可直接从几种简单分式核对分母和求导变量。
- 将临时阅读说明收进选择器，给小窗的应用、确认和原图核对留出位置。

## 1.5.0-preview.22 · 源码预览

- 支持在手写公式草稿里直接点符号，改大小写、数字、运算符、希腊字母和部分上下标。即时预览，可取消、撤销或改整式。
- 在本机手写识别空闲时尝试核对第二稿。不同结果可以切换，部分差异会标色。首稿不必等第二稿。
- 调整窄窗口中的原图和排版比例。长式支持向右看、回到开头和方向键。
- 本机问一条独立算式时，如果答复只有原式的小片段，会标明回答不完整。

## 1.5.0-preview.21 · 源码预览

- Apple 芯片 Mac 可给本机阅读加装手写识别。粘贴或拖入一小块笔记，选择「手写公式」或「手写图文」。本机截图也能直接切换。
- 草稿和原图同屏，支持放大、修改、预览排版和重选。确认后再翻译或提问，单独公式支持复制 LaTeX。笔迹仍会误识别，请先核对。
- 手写内容仅用本机处理，切换阅读服务后不会自动转发。识别和阅读共用运行环境，模型依次运行。
- 改进对独立公式的简短问答，减少猜测未定义的物理含义。部分照录的数学符号可直接排版。

## 1.5.0-preview.20 · 源码预览

- 对需要核对的单行公式，卡片可同时显示原图和排版。点「校正公式」直接改写，切换预览或放弃改动。改进本机识别，减少把单独算式继续当作文字翻译的情况。
- 等待时可以看本次截图和已经过的秒数。点图查看原图。公式原图展开时，仍可直接停止本机处理并重选。
- 单段英文可以在等待时划词，短译文生成完成后保持原字号和首行位置。
- 深色外观保留截图和图注缩略图的原色。修复图标滤镜误改纸面和笔迹颜色的问题。
- 本机识别单独的印刷公式时，若唯一的高置信定位框完整覆盖了全部笔迹，省去两次重复定位。框边和框外仍检查每个像素，有标记就保留原来的复查。

## 1.5.0-preview.19 · 源码预览

- 译文旁出现「核对条件」时，可以先假设英文前半句成立，再换到后半句，查看另一半能否推出。原句下划线跟着切换。不必先问 AI，也不会额外发送请求。
- 回答里的「正反看」能直接打开原句。划选查词后可回到先前的判断，继续写追问。长句跨过下划线仍可选中。
- 自动大小的卡片随条件展开和收起。手动调过大小的窗口保持原尺寸。

## 1.5.0-preview.18 · 源码预览

- 首页、阅读卡片、试读、设置、卡片盒和本文速查统一了浅色与深色外观。常用按钮在小窗口里更容易找到。
- 截图阅读按住 Shift 放大细节，松手时按最终位置裁剪。粘贴图片和重选都能先放大。公式原图可以点按放大、拖动和键盘平移。
- 本文速查编辑期间防止其他卡片覆盖草稿，退出前提示未保存的修改。卡片盒按保存位置标出原词。
- 文稿访问等候期间可以继续阅读或退出。卡片盒和本文速查会说明读取进度，恢复权限后可以重新读取。设置页分开说明图片阅读和屏幕录制权限。
- 修正本机处理方式显示、首次设置推荐文字的对比度、窄屏型号截断和部分输入框的输入法确认。

## 1.5.0-preview.17 · 源码预览

- 在回答里点「对照原文」，可同时读本段译文。划中文再查，点「返回」接着看原问题和未发的草稿。长译文展开后可定位到先前选中的词。
- 一部分英文原文会提示条件方向、被动结构或所属关系。只在原文旁显示，不改变译文和复制结果。提示和模型回答都可能误读原文。
- 翻译完成时保留正在划选的英文。查看截图时，重选入口集中在原图旁。

## 1.5.0-preview.16 · 源码预览

- 阅读卡片可以试代入分段函数。输入一个数，查看命中的行、边界缺口或多个同时成立的条件。仅支持部分独立分段式。无需额外模型请求。
- 直接问时可以同步核对行号。试算框与提问框互相独立，核对内容不会混进译文或改变复制结果。
- 本机读图会再核对孤立公式旁的短说明。补读时保留原图核对提示。原式识别、中文解释和数值仍可能出错。
- 本机直接问单行公式时，粘贴文字和已识别的同一行公式都要求按原式作答。

## 1.5.0-preview.15 · 源码预览

- 本机读图时，按公式的实际位置核对旁边的英文，减少只有等式、漏掉说明的情况。字母大小写或下标仍有疑点时，保留原图核对提示。
- 单行函数式和公式区域的内容逐项相符时，恢复分式等数学排版，保留原字符和不确定性提示。
- 直接问截图中的单行公式时，要求用完整中文解释原式依据。多行公式、分段条件和模型判断仍需对照原文。

## 1.5.0-preview.14 · 源码预览

- 同一句有多个限制时，可以单独核对后面的数字。中英文中同一个数的范围明显不同时，在译文旁提示原文依据，保留原译文和复制结果。
- 本机翻译区分比较方向和是否包含等号。遇到分数、比例等容易截断的说法时，减少不完整的数字提示。
- 直接问截图中的独立公式时，本机阅读会整理识别带来的多余排版空格，并要求结合原式解释运算。原文、校正和对照位置保持不变。

## 1.5.0-preview.13 · 源码预览

- 「对照原文」把英文和回答放在一起。长回答可以逐屏阅读，再查一句后返回原来那一处，或点「回到正文」继续读译文。
- 窄窗可以定位和左右移动长公式。截图里的单字母有明确公式依据时，改善带空格的行内排版。
- 短卡增加「写追问」入口。按 ⌘ Enter 或 Ctrl Enter 回到已打开的输入框，保留未发送的草稿。

## 1.5.0-preview.12 · 源码预览

- 划选明确的比较词或数字，顶部提示临界值是否包括在内。「问这一处」同时保留英文里的写法。提示在本机根据原文生成，不另发请求。
- 本机阅读简短的单字母公式段落时，减少模型要读的重复文字。翻译和补救结果都会逐句核对符号和出现次数，允许中文调整同一句里的语序。
- 数字提示不能判定整句的逻辑，符号核对也不能保证变量含义正确。推荐词可能变少，可以直接从原文划词查询。

## 1.5.0-preview.11 · 源码预览

- 点「再查一处」回首页继续输入。点「回到阅读」找回最近的卡片。首页草稿、选区、卡片里还没发出的问题都能在窗口间切换时保留。
- 卡片叠在一起时，点「下一张」或按 Ctrl Tab 切换，按 Ctrl Shift Tab 往回切。窄窗口点「•••」展开操作。挡住当前窗口的浮窗会暂时让开，移开或切出后恢复原来的置顶选择。
- 修复了快速载入示例或手动读取剪贴板后光标跳回开头的问题。切换窗口本身不调用翻译服务。[使用与限制](docs/next.md#在几处英文之间切换)

## 1.5.0-preview.10 · 源码预览

- 安装到 Mac 的 Next 能识别未下载的卡片和本文速查。旧卡在云端时，仍可查词、看解释。点「下载到本机」取回资料，下载完成后再保存，不会因为点了下载就改写笔记。
- 在卡片盒编辑时遇到文件冲突，可逐项对照两份内容，先合并到草稿，再决定是否保存。本文定义有冲突时，刷新后可以把草稿另存一条。详见[使用说明](docs/next.md#需要旧卡片或本文定义时)。
- 这次核对了文件状态、窗口操作和两处英文选区。测试中用隔离文件模拟未下载与取回，未覆盖各种云盘的真实网络故障。解释仍可能添加原文没有的限定。

## 1.5.0-preview.9 · 源码预览

- 点「对照原文」后，直接划选里面的英文查词或提问。点「返回」可以接着看刚才的讲解和原文，继续写上一个没发出去的问题。
- 划选中文或英文后按回车打开提问框，写好再按回车发送。小窗口优先显示回答，向下滚动可以再看问题。修复了手动缩小卡片后复制和数据去向按钮被遮住的问题。
- Mac 本机读图时，收起公式后可以立刻再打开。识别和翻译仍在继续。模型可能把条件说反或弄混变量含义，请留意[核对提示](docs/next.md)。

## 1.5.0-preview.8 · 源码预览

- 在 Mac 本机读图时，点带下划线的公式编号就能放大对应的原式，按 Esc 回到原处。纸面编号和浏览进度分开显示。
- 图上只有一条独立公式、符号和两次识别到的右侧编号吻合时，卡片可补显示编号，复制完整译文时一并带上。原始转写和问答输入保持不变。
- 本机识别时复用同一选区的文字位置，核对容易漏读的数字和条件。部分排版不完整的选区可在本机逐行补读。长段落仍可能等待几十秒，请留意[核对提示](docs/next.md)。
- 本机图片翻译遗漏一个行内公式时，在符合条件的情况下带上行内符号再试一次。重试后仍有公式缺失、重复或调换时会拦下译文。

## 1.5.0-preview.7 · 源码预览

- 用 Mac 本机阅读图片时，第一段译文出现前就能点「停止并重选」。取消后原图仍在，已经读出的清晰文字可以接着翻译。
- 本机公式识别移到独立进程。卡片在识别期间更容易移动和关闭，图片中没有检测到公式时省去转写模型的加载。识别超时、文件损坏或进程意外退出时，会显示可以采取的下一步。
- 首页的「开始阅读」按钮会向辅助技术标明正在打开卡片。此时回到首页新写的文字会保留。参阅[操作与限制](docs/next.md)。

## 1.5.0-preview.6 · 源码预览

- 在 Mac 本机阅读图片时，可直接放大原图里的公式，依次查看多处符号。等待译文时就能核对，按 Esc 收起后接着读。
- 缩小窗口时，阅读界面随可用空间一起调整，避免右侧按钮留在窗外。
- 对整行公式和前后文清楚的选区，尝试按图中位置复原。翻译时减少重复处理，保留原式和核对提示。公式排版正常也可能认错字形。
- 减少本机阅读包校验和运行时的内存占用。系统提示内存紧张时，空闲模型提前退出。参阅[使用与限制](docs/next.md)。

## 1.5.0-preview.5 · 源码预览

- 划选英文也能点「问这一处」。同一个词出现几次时，对照原文会标出选中的位置。查词后可以直接就原文提问，无需重新选词。
- 查词后提问只带当前段落、所选位置和问题。已有卡片的释义、笔记不会附在请求里。需要时仍可选择带上上一轮问答。
- 在常用窗口里，长答案能单独滚动，追问输入框保持可见。短窗仍可滚动阅读。
- 在译文下方对照常见英文时刻，保留原始写法和时区。改进本机翻译的时间表达，减少普通句子中的宽泛推荐。模型仍可能误读条件或同一词的不同用法。参阅[使用与限制](docs/next.md)。

## 1.5.0-preview.4 · 源码预览

- 在支持「服务」的 Mac 应用中，选中一小段英文，右键点「服务」→「用 Slipstream 阅读所选文字」。无需复制或录屏。读完关卡，原文不变。
- 使用本机阅读包时直接查。其他处理方式先显示选区和去向，可以修改或取消。切换服务时，之前的确认失效。
- 短卡展开原文、切到中英对照或放大字号时，自动为文字留出空间。手动调过大小的卡片维持原尺寸。
- 通过选区启动后优先显示阅读卡片，保留原应用的焦点和首页草稿。系统服务接收的文字从临时阅读开始。参阅[构建、使用与限制](docs/next.md)。

## 1.5.0-preview.3 · 源码预览

- 在段落旁点「直接问」，或选中译文后点「问这一处」。打开输入框和对照英文都不会额外请求模型。
- 接着上一次回答追问，可核对使用了哪轮问答。本机阅读包以外的服务每次默认关闭附带问答。换选区、换服务、收起解释时解除关联。
- 划词时临时借用上方工具栏，避免遮住短卡片的正文。可用 Esc 取消。参阅[使用与构建说明](docs/next.md)。

## 1.5.0-preview.2 · 源码预览

- 在阅读卡片里从原图重选，保留原卡。只读确认的范围，取消或切换服务时不提交。
- Mac 本机阅读能单独识别图注时，保留原图对照并标明「仅依据图注」。图示关系和术语仍需核对。
- 在图片译文与讲解中排版部分缺少定界符的上下标等式。原始字符和选词位置保持不变。
- 修复阅读窗口恢复期间可能再次关闭的问题。参阅[使用与构建说明](docs/next.md)。

## 1.5.0-preview.1 · 源码预览

- 阅读卡片先展示可读的译句。点「讲解这段」或划中文追问，等回答时也能对照原文。保留英文查词和按需保存。
- 支持先在本地裁剪粘贴、拖入或选择的图片。截图遇到权限限制时可回首页粘贴。
- Apple 芯片 Mac 可选装本机阅读包。安装前说明下载和空间需求，阅读时无需 API Key，空闲后释放模型。
- 改进首次设置、窄窗口、提示框、最近卡片找回、删除速查后的撤销与请求取消。参阅[使用与构建说明](docs/next.md)。


## 1.4.0 — 2026-10-11

- 首页、首次设置和内置试读统一采用数学论文与教材选区，突出截图阅读和按需选词解释。
- 改善公式编号、跨行公式与正文的顺序保留；公式保留检查失败时，可自动尝试一次文字恢复，仍未通过则保留原文供核对。
- 截图处理失败后可查看和校正已识别文字；校正、取消、重试和更改设置时保留当前操作，避免迟到回复覆盖输入。
- 解释绑定实际选中的位置，区分同一段内同词的不同含义，避免误用另一处的已保存解释；改善原文依据和明确定义的标记。
- 滚动阅读时保留解释操作入口；新解释自动进入可见区域，收起后恢复阅读位置。修复卡片盒快速切换时旧内容覆盖新选择。
- 升级保留已有配置、保存的卡片和本文速查。设置重置会清除凭据和设置，文稿目录中的卡片与本文速查仍保留。

数学识别和解释仍可能遗漏条件或误解公式，重要符号和结论请对照原文核对。

## 1.3.0 — 2026-10-01

- 截图、翻译与解释共用一套支持图片的 API；框选局部词句、公式或小块图文，查懂后关闭浮窗继续读。
- 首页帮助收进圆圈问号，悬停、聚焦或点击查看；保留主要操作与当前处理去向。
- 修复亮色模式快捷键的低对比度，统一亮暗主题的提示、输入和操作状态。
- 首页与首次引导提供清楚的标题拖动区；边缘继续用于缩放窗口。
- 首页采用不透明背景和普通窗口层级，打开卡片盒与本文速查后不再被首页覆盖。阅读卡片仍支持主动置顶。
- 修复卡片盒拖动滚动条后出现大片空白，覆盖长卡片、编辑、窄窗口与 200% 文字缩放。
- Mac 正式版提供 Apple 芯片和 Intel 安装包、Developer ID 签名与 Apple 公证；Windows 同版本保留独立无签名预览。

## 1.2.1 — 2026-09-21

- 修复慢速环境下英文回复草稿的状态竞争，避免新输入被旧内容覆盖。

- 改善截图中独立希腊字母的检测：对较弱的小符号候选增加像素识别核验，保留 α、θ 等符号；继续提示需要核对。
- 调整公式裁剪边界，避免相邻行的像素混入公式；修复正文与公式之间的重复标点，序数词不再被锁定为数学内容。
- 核对页可点击公式直接定位编辑；编辑时同时显示原始截图，支持放大和滚动，并可直接提交校正内容翻译。
- 修复核对阶段从截图进入校正的按钮被禁用；切换截图和核对时保留尚未确认的修改。

## 1.2.0 — 2026-09-18

- 正式安装包在截图入口自动进行本地公式识别，恢复帽子、上下标、分式与矩阵的 LaTeX，并按位置合并正文；无需 Key，确认前不调用翻译服务。识别组件随应用安装，本机处理截图，不调用通用大模型。

- 修复公式邻近正文重复、标点遗漏和贴边符号识别；核对页优先展示排版后的原文，按需展开 LaTeX 编辑。
- 取消截图安静退出；框选超时给出重新框选提示，避免误报权限问题。
- 新增按论文保留的「本文速查」：从截图中的明确原句提取定义，显式留下后跨截图查询、跨启动继续阅读。
- 支持符号与缩写搜索、手动记录、修正、复制和删除撤销；保留上下标、大小写、LaTeX 和同名不同义的原文依据。
- 首页、菜单栏和阅读卡片均可打开速查；记录独立于长期概念卡片盒。

## 1.1.0 — 2026-09-10

- 面向英文教材、论文和专业文章，首页以截图阅读为主要入口，粘贴英文进入相同的独立阅读卡片。
- 中文译文优先；按需展开上下文术语解释，推荐允许为空，并支持原文选词查询。
- 显式保存为本地 Markdown 概念卡片，支持个人笔记、搜索、关联与反向关联；首页直接打开卡片盒。
- 保留并渲染 LaTeX，数学 OCR 先核对，支持明确选择后的视觉公式转写。
- 首次设置、阅读示例、中文默认 README 与英文说明同步采用阅读定位。
- 独立阅读预览应用身份与配置目录，避免与正式版权限及更新渠道混淆。

- 正式版支持登录时启动，可在设置中关闭；尊重系统中已有的登录项选择。
- 更新 fast-uri、js-yaml 与构建依赖 xmldom 的安全补丁。

## 1.0.6 — 2026-08-17

### Updates stay inside Slipstream

- Check the public GitHub release feed automatically after launch or manually from the Slipstream menu.
- Download updates in the app, show progress in the macOS menu, and ask before restarting to install.
- Keep restart-to-install behind the same draft, task, and clipboard exit protections as a normal quit.
- Publish signed arm64 and Intel update archives with verified metadata and differential-download blockmaps.

## 1.0.5 — 2026-08-17

### Action lists stop at real unfinished work

- Keep completed confirmations, optional controls, and institution-side work out of the user's action list.
- Preserve explicit required and conditional user tasks, with their exact source evidence.
- Recheck proposed tasks, materials, and deadlines with the same configured model before showing them as unfinished work; online providers may charge for this second call.
- Keep DeepSeek's reviewed items bound to their original claims, and accept equivalent Chinese upload and material wording during setup checks.
- Show an honest no-action result without mislabeling the analysis as basic translation.

## 1.0.4 — 2026-08-16

### Model setup is clearer and failures are easier to recover from

- Choose supported online models from a visible menu instead of typing model IDs; local Ollama and custom model IDs remain editable.
- Show the right next step for network problems, provider outages, account limits, custom services, and local Ollama.
- Improve provider retries, cancellation, and response handling, with safer Ollama suggestions for Chinese structured results.

## 1.0.3 — 2026-08-16

### DeepSeek analysis works reliably

- Disable DeepSeek V4's default thinking mode so complete, source-backed results finish within Slipstream's processing window instead of timing out before the final answer.

## 1.0.2 — 2026-08-15

### First use works as intended

- Keep the app visible when the first-use choice opens the main window.
- Restore basic translation for pasted text, clipboard text, and the safe example.
- Ask macOS for Screen Recording access on the first screenshot attempt, so Slipstream is registered in System Settings without requiring the user to add it manually.

## 1.0.1 — 2026-08-15

### A clearer first run

- Explain the API key or ready-to-use Ollama requirement before users choose full analysis, including possible online-service charges.
- Add a short first-task path, a prominent load-only safe example, and an up-front explanation of macOS Screen Recording permission.
- Keep the source-evidence instruction visible above the original text, so users can immediately verify where each conclusion came from.

### A polished macOS installer

- Replace the default DMG window with a branded drag-to-Applications layout.
- Keep both app labels readable in Finder and align the app, arrow, and Applications shortcut to their intended landing zones.

## 1.0.0 — 2026-08-15

Slipstream's first public macOS release.

### Understand the task

- Capture an English screen region, read copied text, or paste text manually.
- Turn the source into an ordered Chinese action path with materials, deadlines, reply requirements, and a complete translation.
- Explain everyday language, professional terminology, and unfamiliar cultural or administrative processes separately.
- Choose between action-first and translation-first result layouts.

### See where every answer came from

- Connect actions and explanations to exact source passages with matching numbers and colours.
- Keep outside explanations visually separate from what the original explicitly states.
- Treat retrieved official pages as sources to review, not automatic proof.

### Move forward without losing control

- Track personal progress without presenting it as verified real-world completion.
- Prepare an editable English reply only when the source requires one.
- Preserve drafts and results through safe navigation, recover recent accidental clears, and warn before abandoning active work.
- Keep clipboard monitoring optional and off by default.

### Privacy and processing choices

- Run screenshot OCR locally with Apple Vision.
- Use local Ollama, Anthropic, OpenAI, DeepSeek, or a compatible configured service for full analysis.
- Use no-setup basic translation through Google Translate with MyMemory as a fallback.
- Collect no telemetry and retain no history of original cases.

### macOS release

- Support macOS 12 or later on Apple silicon and Intel Macs.
- Ship Developer ID signed and Apple-notarized DMG installers for both architectures.
