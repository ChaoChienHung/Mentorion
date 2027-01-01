# REVIEW

做完、等作者確認的工作。還沒做的在 [TODO.md](TODO.md)，欄位與編號規則見 `TODO.md` 開頭。

- **移過來時**：整筆從 `TODO.md` 移過來，編號不變。逐項勾選交付內容，後面補上實際成果；沒做的不勾，寫原因。不要為了配合成果改掉原本的承諾。
- **確認**：只有作者能勾選最上層的項目。勾選後由 Agent 移除，里程碑摘要寫進 [docs/design/journal-design.md](docs/design/journal-design.md)；有「意見」就先處理，再拿掉意見。
- 改成這個格式之前的項目沒有記下背景與驗收，標成「未記錄」。

## 等待確認

- [ ] T-045 題目、選項與詳解補齊圖片、表格與預覽（2027-01-01）
  - **背景與動機：** 作者提出：題目、選項、詳解應該和文章用同一份 Markdown Viewer，能放 SVG、圖片、表格、LaTeX。解析原本就共用，但讀不到筆記旁的圖，選項裡的圖只能放大不能選，收合的列表會切掉圖，編輯時看不到結果。
  - **驗收：** 題目各欄位能顯示所連結筆記的圖片；點選項裡的圖就是選答案，仍可放大；收合的題目只顯示文字；編輯題目時有預覽；Viewer 的問題先改藍圖再複製。
  - **交付內容：**
    - [x] 題目讀得到所連結筆記的圖片；連結多篇時，任一篇有就能顯示，離線也會帶上。
    - [x] 選項點圖就是選答案，放大改用角落的小按鈕。
    - [x] 題庫收合時，圖、表格與程式碼以「[圖]」「[表格]」「[程式碼]」代替。
    - [x] 所有題型編輯時都有預覽；選項、簡答答案與解析可以換行。
    - [x] Ludwigia 的 Viewer 藍圖新增 `cornerZoom`、`renderSummary`，修正句子裡的 SVG 寬度為 0。
    - [x] 一併修正：作答時題目每秒重寫一次，壞掉的圖片會一直重抓；編輯超過 6 個選項的題目會少掉後面的選項；編輯有換行的解析會失去換行。
  - **驗證：** 後端新增 1 項測試；藍圖案例測試、`pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本，在 375px 與 1280px 走過題庫、編輯預覽與測驗點選。**沒有**用真的手機測，離線時題目的圖只測了同步資料。
  - **請確認：** 選項圖片的高度（最高 220px）是否合用。

- [ ] T-015 測驗入口、結束測驗與筆記的題庫（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 「開始測驗」移到筆記頂部，可選既有題庫或外部 AI（`POST /api/quiz/chat-prompt`），兩邊都能選題型、難度、題數；X 與返回鍵直接結束測驗；手機的筆記題庫改成全螢幕；題目敘述加粗；快速筆記按鈕位置統一；手機快速筆記一點就能打字，上方併成一列。
  - **驗證：** 後端新增 1 項測試；`tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本，在 375px 與 1280px 走過測驗設定、作答、切換筆記、結束、題庫。**沒有**用真的手機測。
  - **請確認：** 外部 AI 預設簡答題與開放題、5 題是否合用。

- [ ] T-016 快速筆記離線儲存（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 打開離線使用的裝置，電腦關著時也能看、新增、編輯、釘選與刪除快速筆記，連上後自動同步；兩邊都改過時兩份都留。資料表沒有改，同步多了三種紀錄。規則見 `docs/specs/phone-access-spec.md` §3、§5。
  - **驗證：** 後端新增 6 項測試；`tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用 Vault 副本，在 375px 真的關掉後端，走過新增、重新載入、編輯、衝突與刪除，並核對資料庫。**沒有**用真的手機測。
  - **請確認：** 衝突時另存一則「(2)」是否合用。

- [ ] T-017 載入速度、快速筆記彈出、「更多」與手機目錄（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 手機打開後先顯示任務，沒變的資料不重傳，首頁程式縮小約一半，字型不擋畫面（`docs/tech/loading-performance.md`）。快速筆記改成右下角按鈕與底部彈出，標題可不填。「更多」改成卡片加短清單。手機閱讀頁上方有目錄。「複製提示詞」改名「讓外部 AI 考我」並加說明。
  - **驗證：** `pytest` 317 項、`tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本量過前後速度，在 375px 走過快速筆記、目錄、測驗與離線打開，在 1280px 看過桌面。**沒有**用真的手機測，包括鍵盤彈出時的快速筆記。
  - **請確認：** 浮動按鈕會不會擋到內容。

- [ ] T-018 同步顯示實際階段（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 同步超過 1.5 秒時，頂部依序顯示送出 N 筆（或檢查更新）、下載更新、存到裝置、同步完成；設定裡第一次打開離線使用時也顯示。連不到電腦時照舊顯示「離線中」。規則見 `docs/specs/phone-access-spec.md` §4。
  - **驗證：** `tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本並刻意放慢同步，在 375px 與 1280px 記錄每個階段的出現順序，也試過快速同步、連不到電腦與 24 張假圖片。**沒有**用真的手機測。
  - **請確認：** 1.5 秒的門檻在真的手機上是否合適。

- [ ] T-019 手機分頁、「更多」與綜合練習兩步（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 底部改成今天、筆記庫、題庫、練習、更多；月曆從「今天」打開；「更多」改成獨立的清單頁；到期清單在固定高度內滑動；綜合練習先選筆記再調整題目；題目設定每個屬性一行、左右滑動。桌面不變。
  - **驗證：** `tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本在 375px 操作過各頁，在 1280px 看過桌面。**沒有**用真的手機測。
  - **請確認：** 月曆多點一下是否可以接受；題數與時間沒有滑桿夠不夠用。

- [ ] T-020 手機版重新設計與月曆顏色（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 參考 Noema 重做手機版：首頁改成今天的到期清單；筆記庫與題庫的選單收進「篩選」；閱讀、複習與測驗改成全螢幕，次要功能在「⋯」；返回鍵先關視窗。月曆改成深綠（已完成）、深紅（逾期）、黑（待辦），手機和桌面都是。取捨見 `docs/design/frontend-design.md`。
  - **驗證：** `tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本在 375px 操作過各頁、測驗與返回，在 1280px 比對桌面。**沒有**用真的手機測，包括 Android 返回鍵。
  - **請確認：** 首頁與各頁收起來的功能是否順手，有沒有常用的被藏太深。

- [ ] T-021 Wiki／Synthesis、總做題時間與 `artifacts/`（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 筆記庫、閱讀頁與複習卡標示 Wiki 或 Synthesis，讀自筆記檔的 `type`，不改 Nexus-Vault；編輯自己的筆記會保留 `type`。文件搜尋與 Nexus 的搜尋、相關筆記把 Synthesis 的分數乘 1.2；兩邊 `AGENTS.md` 改成先看 Synthesis。統計頁顯示估計的總做題時間（各題型作答數 × 設定的秒數）。Glimpse、Karen、Gemma4Agent 新增 `artifacts/`，只放行 `.md`、`.csv`、`.json`。Nexus 的 Viewer 同步到新版，並在筆記庫與文章標示類型。
  - **驗證：** 倍數用 16 個問題比過：1.2 時 Synthesis 排第一的從 3 題變 5 題，原本的前五名 80 筆保留 77 筆；1.5 只剩 67 筆。`pytest` 313 項、`tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本在 375px 與 1280px 看過標示與統計（362 題約 2 小時 22 分）。複習卡上的標示沒有另外打開看，**沒有**用真的手機測。
  - **請確認：** 顯示的字用英文 Wiki／Synthesis，Nexus 原本的「來源筆記／主題綜述」也一起改了，是否習慣。

- [ ] T-022 筆記顯示、粗體與大篇筆記的速度（2026-12-31）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 段落與換行前的空格會顯示成縮排；H1–H6 都比內文大且逐級變小；筆記標題自動編號，不改原文；選取文字可按 **B** 變粗體（存在既有的 `note_highlights`，`color` 多一個值 `bold`，不改資料表）；公式多的筆記打開時間約少一半，API 回應有壓縮。原因與做法：`docs/tech/note-performance.md`。`design-journal.md` 改名為 `journal-design.md`。Viewer 的修改先寫進 Ludwigia 的 `markdown-viewer` Blueprint，再複製過來。
  - **驗證：** `pytest`、`tsc`、`lint`、`build`、`check_docs.py` 與 Blueprint 案例通過。瀏覽器用 Vault 副本在 375px 與 1280px 看過編號、縮排、字級、目錄跳轉，以及粗體的新增、疊加顏色、重新載入與移除。**沒有**用真的手機測。
  - **請確認：** 表格公式掃過 125 篇筆記，沒有顯示失敗的；如果看到壞掉的，請記下是哪一篇。標題編號看起來會不會太多。

- [ ] T-023 手機離線使用與連線說明（2026-12-30）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 設定頁的「離線使用」把筆記、題目與圖片存在這台裝置；電腦關著時能看筆記、作答與完成複習，連上後自動同步，排程仍由後端計算。新增資料表 `sync_batches`（下次啟動後端時自動建立），不改既有資料表。`README.md` 用一張表比較兩種連線方式，並分別寫步驟。規則：`docs/specs/phone-access-spec.md`。
  - **驗證：** `pytest`（新增 `test_sync.py`）、`tsc`、`lint`、`build`、`check_docs.py` 通過。用 Vault 副本與獨立的 Chrome，在 375px 與 1280px 操作過：離線打開、作答、重新整理、恢復連線、回應遺失兩次後重送、電腦睡著、移除；在 375px 另測過電腦拒絕、換版本與離線圖片，也從電腦用 Tailscale 網址跑過。**沒有**用真的手機測，包括安裝、背景清除與永久保存。
  - **請確認：** 離線時答對的題目要等同步後才有下次日期，這段時間不會再抽到，是否符合習慣。

- [ ] T-024 回答知識問題先找觸發段落（2026-12-30）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] Mentorion 與 Nexus 的 `AGENTS.md` 新增規則：先找到讓使用者發問的段落，那裡沒解釋再搜整個筆記庫，最後才補充自己的知識。
  - **驗證：** 兩個 repo 各用同一個問題測兩個 subagent，四次都先找到觸發段落，再從另一篇筆記找到相關解釋，並標明哪些是自己補充的。**沒有**測「原段落就有解釋」的情況，也沒有和加規則前比較。
  - **請確認：** 無。

- [ ] T-025 筆記可以用四種顏色標記（2026-12-29）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 在筆記裡選取文字就能標成黃、綠、藍、粉紅，點標記可以換色或刪除；閱讀頁、複習卡、測驗旁的筆記都能用。標記存在新表 `note_highlights`，不改內文，下次啟動後端時自動建立。
  - **驗證：** `pytest`（新增 `test_highlights.py`）、`tsc`、`lint`、`build` 通過。瀏覽器用 Vault 副本測過四色、換色、刪除、重新整理、測驗視窗與閱讀頁同步、存檔失敗時復原、找不到原文；看過 375px。複習卡只確認共用同一元件，沒有另外操作；**沒有**用真的手機長按選取。
  - **請確認：** 顏色要不要有固定意義（例如黃色是重點、粉紅是不懂的）。

- [ ] T-026 編輯器可貼上圖片；必修／選修改名為推進／鞏固（2026-12-29）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 新增與編輯筆記時可以貼上、拖曳或選擇圖片，儲存時存進該篇的 `img/`（`POST /api/library/notes/{id}/images`）。畫面與文件上的「必修／選修」改成「推進／鞏固」（英文 Progress／Review），計分規則與 API 欄位名稱不變。
  - **驗證：** `pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過（`test_library_layout.py` 新增上傳測試）。瀏覽器用 Vault 副本以模擬的貼上與拖曳事件測過新增、編輯、預覽與取消，也看過 375px 版面。**沒有**用真的剪貼簿或真的手機測。
  - **請確認：** SVG 要儲存後才看得到，編輯時的預覽不顯示。

- [ ] T-027 標籤改成輸入式，目錄改成整頁高度的右側欄（2026-12-28）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 標籤移到標題下方，改成邊打字邊建議的輸入框，取代整排按鈕；新增與編輯筆記、AI 整理、題庫改標籤、新增題目都用同一個元件。目錄展開時佔滿整個頁面高度（Nexus 相同）。
  - **驗證：** `tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用 Vault 副本操作過編輯筆記的標籤與目錄（桌面、375px）。沒有用真的手機測。
  - **請確認：** 要換主要標籤，得先移除原本的第一個再重新加。

- [ ] T-028 筆記互連、目錄、並排圖、測驗全螢幕與一篇一個資料夾（2026-12-28）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] `[[標題]]` 可連到其他筆記，並列出反向連結；閱讀頁右側目錄；相鄰的圖並排；隔行的引用接成一塊；標題各級差距放大；檔名有空格的圖可顯示。單篇測驗與複習視窗可全螢幕、切換或並排筆記；綜合練習與題庫練習可全螢幕。新筆記存成 `library/<slug>/index.md` 加 `img/`，舊筆記可用 `library_layout` 搬。
  - **驗證：** `pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過（新增 `test_library_layout.py`）。瀏覽器用 Vault 副本看過閱讀頁、單篇測驗（桌面、375px）與複習視窗（桌面）。搬移在副本上跑過，10 篇內容雜湊前後相同。綜合練習的全螢幕在桌面看過；題庫練習的**沒有**操作過，也沒有用真的手機測。
  - **請確認：** 無。

- [ ] T-029 適性配題（Adaptive mix）（2026-12-27）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 「AI 出題」與單篇筆記的測驗設定新增「適性配題」勾選框，記住上次的選擇（一開始不勾）；勾選後由後端依熟練度算出各題型的題數，LLM API、Prompt Bridge 與從題庫抽題都照它。設定頁可調整各熟練度的比例並還原預設。綜合練習不套用。新增資料表 `quiz_mix_settings`，不改既有資料表。契約：`docs/specs/review-mode-spec.md` §4.7。
  - **驗證：** 新增 `test_quiz_mix.py`；`pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用暫存 Vault 與假的本機 LLM，在桌面與 375px 看過設定頁、從任務進入的「AI 出題」與抽題測驗；閱讀頁的測驗在桌面看過，抽到的題型與顯示一致。**沒有**用真的 LLM 測它是否照題數出題，也沒有在瀏覽器操作「新增任務」與測驗面板的自動出題。
  - **請確認：** 預設比例是否合適。

- [ ] T-030 綜合練習看不到新連結題目的筆記（2026-12-27）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] `GET /api/notes` 的 `question_ids` 改從 `note_questions` 一次查出（`question_ids_by_note`），不再讀停用的 `notes.question_ids`。
  - **驗證：** 新增 `test_notes_list_question_ids_come_from_links`（舊程式會失敗）；與適性配題合併後 `pytest` 271 passed、`check_docs.py` 通過。瀏覽器用暫存 Vault 看過綜合練習（桌面、375px）；前端沒有改動。
  - **請確認：** 無。

- [ ] T-031 共用 Markdown Viewer、離線文件搜尋與因果鏈規則（2026-12-25）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 筆記、題目與快速筆記改用共用 Viewer：表格與長公式可左右捲動；圖片、SVG、HTML 圖可點開放大；程式碼有上色、行號與複製；網址縮短或顯示成卡片。新增唯讀端點 `GET /api/library/notes/{id}/files/{path}` 讀取筆記旁的圖檔。新增 `tools/bm25_search.py`。AI 整理筆記的提示詞改為用完整句子寫因果推導，不再要求 `->` 箭頭串。
  - **驗證：** `pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過（新增 `test_note_files.py`）。用新舊版本顯示 10,174 段既有文字，10,161 段相同，其餘是補上顯示的公式與圖片或縮短的網址。瀏覽器用 Vault 副本看過筆記、SVG 圖與題目表格（桌面、375px）。**沒有**用真的手機或真的 LLM 測。
  - **請確認：** 從 Nexus 匯入的筆記，表格公式裡的範數 `\|` 仍顯示成單直線，和以前相同。

- [ ] T-032 手機連電腦使用（第一步，不含離線）（2026-12-23）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 手機寬度改用底部導覽（`MobileNav.tsx`），側欄變成「更多」的全螢幕選單；閱讀頁工具列可點開、點外面關閉；筆記庫標題不再被日期截斷；iOS 輸入框不再自動放大；可加到主畫面（`manifest.webmanifest`、`icons/`）；`npm run phone` 與 `MENTORION_ALLOWED_HOSTS` 供 Tailscale 使用，步驟見 `README.md`。
  - **驗證：** `tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用 Vault 副本看過 375px 各頁（AI 導師除外）與桌面，沒有左右溢出。用模擬的 Host 測過：列出的名稱可連，其他名稱以及 `*`、`.ts.net` 這類萬用寫法都回 403。**沒有**用真的手機、真的 Tailscale 或主畫面模式測。
  - **請確認：** 底部四個常用分頁是否選對。

- [ ] T-033 標籤統計改成每個標籤都計入，圓餅圖換成長條圖（2026-12-23）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] `/api/stats` 的 `tagStats`、`timeByTag` 把每篇計入它的每個標籤（取代「只算主要標籤」）；統計頁兩張圖改為 `TagBarChart.tsx`，只顯示數量；移除不再使用的 `recharts`。側欄底部改為固定顯示「今日學習量」、「快速筆記」、「使用手冊」，Google Calendar 連線與同步控制台入口移到「設定」。契約：`docs/specs/review-mode-spec.md` §4.4。
  - **驗證：** 新增 `test_stats_count_a_note_under_each_of_its_tags`；`pytest`、`tsc`、`lint`、`build`、`check_docs.py` 通過；瀏覽器用 Vault 副本看過（桌面、375px）。**沒有**實際登入 Google 測連線。
  - **請確認：** 總數不重複、標籤列會重疊的說明文字是否清楚。

- [ ] T-034 筆記內加入任務、筆記搜尋、測驗自動停止計時、必修與選修對調（2026-12-23）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 閱讀頁「加入任務」視窗（`ScheduleNoteModal.tsx`）；「新增任務」可輸入標題或標籤並依標籤篩選（`NotePicker.tsx`），不再預選第一篇；最後一題作答後停止計時；必修＝New 與 `>= 25` 題 Practice、選修＝Revision 與 `< 25` 題 Practice，分數與每日學習模式規則不變（`/api/stats` 的 `corePoints`／`electivePoints`、`corePracticeCount`／`electivePracticeCount` 意義對調，下方舊項目以此為準）。刪除沒有程式讀取的範例檔 `data/questions.json`。
  - **驗證：** `pytest` 240 passed、`tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用 Vault 副本看過搜尋、鍵盤選取、加入任務與計時停止（1211px）；加入任務與筆記搜尋也看過 375px。沒有測限時測驗與綜合練習頁的計時（共用同一段計時程式）。
  - **請確認：** 「對調」解讀為兩邊名稱互換，不改計分。

- [ ] T-035 筆記與題目改用標籤（取代階層式分類）（2026-12-23）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] `tags` 1–3 個、第一個為主，清單來自同步來源（`GET /api/tags`）；有連結的題目跟著筆記；題庫、筆記庫、綜合練習、統計的篩選與兩條 AI 軌道都改用標籤；啟動時轉換一次（`domain/tag_migration.py`，舊欄位保留）。修正：已複習的筆記搬動檔案後，重新同步會把任務當成來源已刪而結束。契約：`docs/specs/review-mode-spec.md` §4.6、`docs/api.md`（標籤）。
  - **驗證：** `pytest` 240 passed（新增 `test_tags.py`）、`tsc`、`lint`、`build`、`check_docs.py` 通過。Vault 副本：啟動轉換與重新同步前後，任務、題目連結、熟練度的內容雜湊相同。瀏覽器看過筆記庫篩選、統計、題庫批次改標籤（1211px）與筆記編輯的標籤選擇（375px）。**沒有**用真的 LLM 測出題與整理。
  - **請確認：** （統計算法已由上方項目取代）完成紀錄改用筆記目前的標籤。

- [ ] T-036 全新資料庫第一次開啟的 500（2026-12-22）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 第一次開啟時多個請求同時建立預設使用者，後到的改為使用已建立的那一筆，不再回 500（`dependencies.py` `get_current_user_optional`）。
  - **驗證：** 新增 `test_default_user.py`（4 個請求強制同時建立），未修正時會失敗。
  - **請確認：** 無特別項目；現有資料庫不受影響。

- [ ] T-037 快速筆記彈出視窗（2026-12-22）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 新表 `quick_notes`（只新增，啟動時 `create_all` 建立）、`/api/quick-notes` 增刪改查、`QuickNotes.tsx` 彈出視窗（側欄與 `⌘.` / `Ctrl+.`；搜尋、釘選、刪除確認、草稿保留、衝突時拒絕覆蓋；手機為列表／內文兩層）。與學習筆記 `notes` 分開。
  - **驗證：** `pytest` 237 passed（新增 `test_quick_notes.py` 8）、`tsc`、`lint`、`build`、`check_docs.py` 通過。瀏覽器用暫時 HOME／vault（:8010／:5180）：新增、編輯、儲存、衝突、刪除、取消釘選、Esc 後草稿仍在、公式與表格顯示，1440px 與 375px。真實 `app.db` 沒動。**沒有**測登入多帳號的介面（API 有測隔離）。
  - **請確認：** 視窗排版與快捷鍵。

- [ ] T-038 排程統一到 FSRS-5（取代 SM-2 與題目冷卻表）＋複習中／封存（2026-12-17）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] **FSRS-5 純 Python**：`domain/fsrs.py`，依 Noema `docs/specs/fsrs-spec.md`；保留率 0.9、最長 180 天、熟練度 0–6 由穩定度換算（6＝已熟練，只是標籤）。共用測試資料複製到 `tests/fixtures/fsrs-vectors.json`，全部通過（規格與資料沒發現問題）。
    - [x] **題目**：`question_schedule.py` 改成每次作答跑 FSRS（答錯 1、答對／「算我答對」3、`mastery_rating` 1–4），`question_mastery` 加 `stability`／`difficulty`，作答記錄作答前狀態（`prev_*`）供「算我答對」重算。申論 `score` 0–5 保留，後端另回 `review_grade` 1–4。
    - [x] **筆記任務**：新 `domain/note_schedule.py`；A（2ⁿ）／B（3ⁿ）改四級（忘了降一階、困難維持、記得／簡單升一階），上限 180；C 改 FSRS（舊進度用 SM-2 換算）。拿掉 365 天畢業與 ease-factor 端點；任務評分四級。
    - [x] **封存**：`questions.status`／`notes.status`；`POST /api/questions/batch/status`、`PATCH /api/notes/{id}/status`、`GET /api/questions?status=`。封存的不進題目池、不排任務，排程保留。題庫頁逐題／批次封存＋篩選；閱讀頁側欄封存按鈕。
    - [x] **啟動換算**：`domain/fsrs_migration.py`（非破壞、可重入，`app_migrations` 記一次性步驟）：舊 0–5 評分換四級、題目 S＝舊冷卻天數 D＝5、Pattern C 筆記 SM-2 換算、已畢業筆記重新排一筆 Revision。
    - [x] **前端／提示**：四級評分按鈕（`utils/reviewGrades.ts`）、`computeSuggestedRating`、任務卡與交卷文字、蘇格拉底口試 `rating`（`study_coach.REVIEW_GRADE_RULE` 三軌共用）。文件：spec §1–§6、`api.md`、user／llm guide、README、AGENTS 不變條件等。
  - **驗證：** `pytest` 229 passed（新增 `test_fsrs.py` 28、`test_fsrs_migration.py` 5，改寫 `test_question_schedule.py` 7 與多個排程測試）；`npx tsc --noEmit`、`npm run lint`、`npm run build`、`python3 tools/check_docs.py` 通過。**舊資料（真實 Vault 的副本，scratchpad）**：任務評分換算 11、完成紀錄 11、review_logs 20、題目作答 0；題目補 S／D 168 列（熟練度分佈不變：99 列 1、69 列 2，原本都沒有到期日，補成 2026-12-16～20）；Pattern C 筆記換算 4 篇；已畢業筆記 0 篇 → **新增任務 0 筆**；第二次執行 0 變動。真實 `app.db` 沒動。瀏覽器（Vault 副本，:8010／:5180，暫時 HOME）桌面與 375px：B 筆記評「簡單」→ 3→9 天；C 筆記評「忘了」→ S 6→1.3216、與 Python 計算相同；題庫逐題／批次封存、篩選、取消封存；封存題目不進題目池（API）；筆記封存後任務隱藏、取消封存回到原日期；console 無錯誤。**沒有**在瀏覽器跑一輪測驗看交卷建議評分、沒有測 AI 批改與口試（無 API Key）。
  - **請確認：** 舊題目到期日回填後多數在這幾天到期（舊冷卻只有 1／3 天）；Nexus 仍送 `mode: "sm2"` 與 0–5 分（後端相容換算），是否要改成 `grade`；`completedSeries` 現在是「熟練度 6 的筆記＋舊畢業紀錄」。

- [ ] T-039 每日學習模式雙軌學分制＋側邊欄 Info 使用手冊與 Tri-Track Help LLM（2026-12-16）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] **雙軌學分制（Core vs. Elective Credits）**：`study_completions` 非破壞性新增 `questions_answered` 欄位（`main.py` `_ensure_sqlite_columns` 自動補欄），`POST /api/tasks/practice-log` 寫入結構化作答題數。每日學習模式（`schemas/daily_mode.py`、`domain/daily_mode.py`、`GET/PUT /api/daily-mode`）改為選修推進學分制：`New` `+2 pt`、`Practice (>= 25 題)` `+1 pt`，預設每日目標 `10 pt`（`1–200`）；`Revision` 與 `Practice (< 25 題)` 歸入必修／鞏固學分（各 `+1 pt`）。`GET /api/stats` 的 `todayStudyLoad` 回傳 `corePoints`、`electivePoints`、`corePracticeCount`、`electivePracticeCount`，總分 `points` 嚴格等於 `corePoints + electivePoints`。前端 `DailyModePanel` 與側邊欄「今日學習量」同步更新。
    - [x] **側邊欄 Info 使用手冊＋Tri-Track Help LLM**：新增單一真相來源 `docs/guide/user-guide.md`；後端新增 `schemas/help.py`、`domain/help_assistant.py`、`api/v1/routers/help.py`（`GET /api/help/doc`、`POST /api/help/ask-prompt`、`POST /api/help/ask`），Cloud API、Local LLM 與零金鑰 Prompt Bridge 共用同一份手冊與 prompt 模板。前端側邊欄底部新增 Info 按鈕與 `HelpModal`（桌面雙欄閱讀＋提問、手機雙分頁切換，依 `/api/llm/status` 自動能力鎖定並預設切至可用軌道）。
  - **驗證：** `pytest` 187 passed（更新 `test_daily_mode.py` 含 `test_daily_mode_points_for_completion_rules` 與 `test_dual_credit_practice_threshold_splits_core_and_elective`；新增 `test_help_assistant.py` 4 個涵蓋文件讀取、Prompt Bridge、Mock Local/Cloud LLM 與未設定 400）；`npx tsc --noEmit`、`npm run lint`、`npm run build`、`python3 tools/check_docs.py` 通過。尚未在真實瀏覽器開起來目視檢查桌面／手機版面與實際呼叫真實 LLM。
  - **請確認：** 既有用戶若 DB 裡已存有舊的 `daily_target = 5`，需手動在 Daily Mode 設定改成 `10 pt`（未自動乘 2 以免改動既有設定）；確認 `user-guide.md` 內容與措辭是否符合預期。

- [ ] T-040 可變數字題目（參數化題目）（2026-12-16）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 題目可帶選填 `variables`，文字裡用 `{{公式}}`；`core/question_variables.py` 以 AST 白名單求值（不用 `eval`），存檔時試算擋下壞公式，`/quiz/pool`、`/quiz/load`、`/quiz/generate` 每次代入新數字（`variable_values`），題庫與編輯畫面保留模板。出題規則加上用法說明與適合／不適合的例子（三條軌道共用），Function Calling 宣告加 `variables`。前端：手動出題加「可變數字（選填）」欄（`v = 40..120 step 10`、`t = 2, 3, 4`），填空題編輯器裡公式寫成 `{=公式}`；題庫列顯示「變數」標籤；參數化填空題的「算我答對」不再把數字存成別名。
  - **驗證：** `pytest` 180 passed（新增 `test_question_variables.py` 7 個：求值白名單與拒絕 `__import__`／屬性存取／超大次方、數字格式、schema 陣列形式與各種壞模板、代入後答案在選項內、prompt 例子只在適合題型出現、API 存模板＋測驗回代入副本＋壞模板 422＋編輯移除變數、填空別名不寫入模板）。`tsc`、`lint`、`build` 通過。瀏覽器（Vault 副本，:8010／:5180）：在題庫新增速度題，練習時題目變成「時速 80 公里行駛 2 小時」、選項 160／82／40／320，選 160 判對、解析顯示「80 × 2 = 160」；30 次抽樣 `t` 平均分布；填空題 `{=a} + {=b} = {{{=a+b}}}` 能載入並原樣存回。修了新增後「可變數字」欄沒清空。**沒有**用真的 LLM 出題看它會不會適度使用變數；手機版只確認版面沒壞，沒看到題庫列上的新標籤。
  - **請確認：** 公式可用函式是否夠；`short_answer` 的參考答案代入數字後，AI 批改是否會用到（目前 `short_answer` 判分照舊）；要不要在題庫列加「預覽一組數字」。

- [ ] T-041 題庫頁效能＋選擇題干擾選項規則（2026-12-16）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] `QuestionBankView` 一次只畫 10 題，捲到底自動再載 10 題（另有「顯示更多」按鈕），列改成 memo、處理函式穩定，勾選／展開／打字只重畫變動的列。`quiz_engine._question_rules` 在要求 `mcq` / `multi_select` 時加入干擾選項規則（同概念、部分正確、長度相近、「以上皆是／皆非」只偶爾使用），三條出題軌道共用。
  - **驗證：** 真實題庫（941 題）量測：勾選 697→27 ms、搜尋輸入 753→21 ms、開頁 2.1→0.6 s（dev 模式）、DOM 節點 66k→3k；捲動載入 10→20 題。`pytest` 173 passed（新增 `test_option_rules_only_when_choice_types_requested`）、`tsc`、`lint`、`build` 通過。**沒有**用真的 LLM 實際出題看新規則的效果；手機版版面沒有變動，沒有重新檢查。
  - **請確認：** 拿幾篇筆記實際出題，看干擾選項是否變得難以分辨、長度是否平均。

- [ ] T-042 題庫：題目搬進 SQLite＋不綁筆記的題庫頁（2026-12-16）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] **題目存進 SQLite**：新增 `questions`（一題一列，`payload` 存驗證後的 `QuizQuestionItem`）與 `note_questions(note_id, question_id, position)`（唯一的連結來源，`position` 最小為 owner）。`Note.question_ids` 改成從連結表推導的唯讀屬性，原本 JSON ↔ `notes.question_ids` 的雙向同步、自我修復與 `verify_bidirectional_consistency` 都拿掉（改成 `verify_question_links`）。`domain/question_bank.py` 重寫，函式名稱大致不變，router 只改呼叫參數。
    - [x] **一次性匯入**：啟動時若 `questions` 為空且有 `questions.json`，就匯入（連結取 `note_ids`、舊 `notes.question_ids`、`source_doc_id` 的聯集，只留存在的筆記），成功後改名 `questions.json.migrated`。舊欄位 `notes.question_ids` 保留不刪（非破壞性）。
    - [x] **不綁筆記的 API**：`GET /api/questions`（分類／筆記／連結狀態／題型／難度／熟練度／關鍵字篩選＋排序＋facets）、`GET|PUT|DELETE /api/questions/{id}`、`POST /api/questions/batch/update`（改分類；set/add/remove 筆記連結）、`POST /api/questions/batch/delete`、`GET /api/questions/export?format=json|csv|md`；`POST /api/quiz/pool` 可帶 `question_ids`。Schema 在 `schemas/quiz.py`（`QuestionBank*`、`QuestionBatch*`、`QuestionContentUpdateRequest`）。
    - [x] **前端題庫頁**：主導覽新增「題庫」（`QuestionBankView`），可篩選、展開看答案、逐題編輯（未連結題目也能改題幹／選項／答案／解析）、改連結、刪除；多選後批次改分類、加入／移除／取代筆記連結、刪除、練習所選；新增題目與匯出也在這裡。新元件 `QuestionLinkPickerModal`。`ManualQuestionComposer` 編輯一律走 `PUT /api/questions/{id}`。
    - [x] **收掉舊入口**：刪除 `UnlinkedQuestionsModal`；筆記庫的「未連結題目」按鈕改成跳到題庫並預先篩「未連結」；綜合練習拿掉「新增獨立題目」（仍可把未連結題目納入練習）。
  - **驗證：** `pytest` 172 passed（新增 `test_question_bank_api.py` 6 個：篩選／facets／有效分類、編輯與刪除未連結題、編輯已連結題保留連結、批次分類與 set/add/remove 連結、批次刪除與練習所選、整庫 JSON 匯出；`test_question_bank.py` 新增舊 JSON 匯入聯集測試；`test_unlinked_questions.py` 改成匯入後變未連結）。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。你的 Vault 已由執行中的 `--reload` 後端自動匯入：941／941 題、852 條連結，與 `questions.json.migrated` 逐欄比對 0 差異。瀏覽器用 Vault 的副本（scratchpad，:8010／:5180）實際操作：編輯未連結題的難度、批次把兩題連到筆記（未連結 89→87）、練習所選兩題進到測驗畫面、刪除確認（941→940）、從筆記庫跳到題庫的未連結篩選；桌面與 375px 都看過，console 無錯誤。過程中修了：窄寬度篩選器被擠成「全…」、批次列被側欄蓋住、手機上批次列不出現、手機列表的操作按鈕擠壓題幹、批次動作後選取殘留。**沒有**用真的 LLM 測 AI 出題（流程沒改）。
  - **請確認：** `/api/questions/unlinked*` 三條舊端點要不要直接移除（前端已不用，保留作相容）；`notes.question_ids` 舊欄位何時清掉；Vault 備份改用匯出 JSON 是否足夠（`questions.json` 不再隨資料更新）。

- [ ] T-043 一批：多選題、統一錯誤格式、題庫匯出、隱藏已完成、npm audit、手機同網段連線、架構檢視（2026-12-14）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] **多選題 `multi_select`**（一題可有多個正確答案，例：選出所有同義詞）：`schemas/quiz.py` 新增 `MultiSelectQuestion`（`options` ≥ 2 且不重複、`answers` ≥ 1 且都是選項；接受選項序號與 LLM 的 `answer` 欄位，驗證後去重並依選項順序排列），加入 `QuizQuestionItem`。`quiz_engine.py`：Function Calling 宣告、中英出題規則與 Prompt Bridge 範例都加入多選題（只在 `question_types` 含它時出現）。手動出題 API 接受 `answers`。前端：`QuizPanel`（核取方塊作答、集合相等判分、標出漏選、答錯進補救流程）、`QuizSetupPanel`（預設勾選）、`AiQuestionPanel`、`ManualQuestionComposer`（可標多個正解）、`QuestionBankManagerModal`／`UnlinkedQuestionsModal`（標籤與所有正解）。題庫檔格式只新增題型，不影響既有題目；沒有改 DB schema。
    - [x] **Graph-Aware 出題補完**：`related_concepts` 原本只在 `/api/quiz/generate` 生效，這次 Prompt Bridge（`/api/quiz/prompt`）也支援（共用 `_related_concepts_block`）。
    - [x] **統一錯誤格式**（TODO P2）：新增 `core/errors.py` 全域 handler，所有非 2xx 都是 `{"detail": str, "code": str}`，422 驗證錯誤另附 `errors: [{field, message}]`，Prompt Bridge 解析錯誤另附 `issues`；未預期例外回 500 且不外洩內部訊息。`detail` 一律是字串，前端既有的 `data.detail` 顯示不用改；`AiQuestionPanel` 改讀頂層 `issues`。`schemas/error.py`、`docs/api.md` 同步。
    - [x] **題庫匯出**（TODO P3，部分）：`GET /api/notes/{note_id}/questions/export?format=csv|md`（`domain/question_export.py`）。CSV 可匯入試算表或 Anki 的「匯入文字檔」；Markdown 是考卷（可選不附解答）。題庫視窗右上加「CSV／考卷」下載。`.apkg` 沒做（需新依賴 genanki）。
    - [x] **Review Journal 隱藏已完成**（TODO P2）：月曆與當日清單的「隱藏已完成」切換，只影響顯示、不刪資料，記在 localStorage；每日點數仍用全部任務計算。原本的「清除已完成」保留。
    - [x] **npm audit**（TODO P2）：`npm audit fix`（不含 `--force`）把 23 個漏洞降到 4 個，只動 `package-lock.json`（semver 範圍內升級，沒有新增依賴）。剩下 4 個 high 都在 `firebase` 的相依（`@firebase/firestore`、`@grpc/grpc-js`），要升 firebase 13（major，可能破壞 Google 登入），留給你決定。
    - [x] **手機同網段連線（MVP）**：`frontend` 的 `npm run dev:lan`（Vite `--host`；後端仍只綁 127.0.0.1，由 Vite 轉發 `/api`，不用 CORS）。README 與 `docs/workflows/development-workflow.md` 加說明與安全提醒。Tailscale 寫進 `TODO.md` 討論區。
    - [x] **清理**：刪除沒被引用的 `frontend/src/api/notes.js`（寫死 `http://127.0.0.1:8000`、用沒安裝的 axios）。
  - **驗證：** `pytest` 129 個通過（新增 `test_multi_select.py`：schema 排序／序號／`answer` 轉換／無效輸入、Prompt 只在選了才出現、Bridge 帶 `related_concepts`、貼回解析、手動出題端點、匯出 CSV／Markdown／不附解答／422／404；`test_errors.py` 6 個：字串 detail、結構化 detail 攤平、驗證錯誤、500 不外洩、未知路由、list detail；`test_rate_limit.py` 與 `test_prompt_bridge.py` 依新格式更新）。`npx tsc --noEmit`、`npm run lint`、`npm run build` 通過。`dev:lan` 以區網 IP 驗證頁面、`/health`、`/api/llm/status` 為 200，後端直連區網被拒。瀏覽器用暫時資料（`HOME`、`MENTORION_VAULT_DIR` 指到 scratchpad，:8010／:5180，無 API Key）實際操作：手動新增多選題（沒勾正解時顯示「請至少勾選一個正確答案」，勾兩個後儲存成功，題庫列表標出兩個正解）；題庫的 CSV／考卷下載內容正確（沒有題目時按鈕不顯示）；綜合練習只選一個正解 → 標出「漏選」並出現補救出題，選對兩個 → 兩個正解反黑；月曆「隱藏已完成」隱藏格子與清單裡的已完成任務、重新整理後仍保持、資料沒有被刪；桌面與 375px 都看過；錯誤格式在真實端點回 `{"code":"bad_request","detail":"Title is required."}`。過程中修了兩個問題：儲存後正解勾選沒清掉；當日任務標題列多一顆按鈕後在中等寬度被擠成一字一行（改成可換行）。另外看到 375px 時月曆格子的日期數字被切掉，是原本就有的，沒動。**沒有**用真的手機與真的 LLM 測。
  - **請確認：** 多選題要不要「部分給分」（目前全對才算對）；錯誤 `code` 清單是否夠用；firebase 13 升級要不要做；以下架構建議要不要排進 TODO。
  - **架構檢視（建議，未實作）：**
    - `api/v1/routes.py` 3,500 行、76 個路由，`frontend/src/App.tsx` 2,400 行：建議依功能拆成 `APIRouter`（tasks／notes／questions／quiz／coach／resources／auth／llm），前端把月曆、總覽抽成元件。屬跨子系統重構，依 `AGENTS.md` 要先確認，這次沒動。
    - 沒帶 token 的請求會落到 `default_user`：本機單人沒問題，但 `dev:lan` 開到區網時，同網路的人都能讀寫資料。若要常用手機連線，建議至少加一個區網共用密碼（或改走 Tailscale，只讓自己的裝置連得到）。
    - 錯誤格式統一後，前端各處的 `data.detail || ...` 可以收斂成一個 `readError(res)` 工具。

- [ ] T-044 可組合本地端工具組與 Schema 驅動架構規劃（已寫入 `TODO.md`）
  - **背景與動機：** 未記錄。
  - **驗收：** 未記錄。
  - **交付內容：**
    - [x] 更新 `TODO.md`（P2 `可組合架構與 Schema 驅動連動`），確立三項核心定位：(1) Mentorion 採開放且可自訂欄位對映的 Document Schema（以通用 `source_doc_id` 橋接，不綁定 Nexus）；(2) 獨立模式具備與 Nexus 一致的 Editorial Minimal Reading Mode，專注 SM-2 排程、日曆與出題（不含 Terminology / Knowledge Graph）；(3) 當與 Nexus 並存時，由 **Nexus 作為主整合入口（Composition Hub）** 掛載 Mentorion API，完整保留 Knowledge Graph 與 Terminology 並組合進複習與出題流程。
  - **驗證：** 完整設計哲學已收錄於 `../Nexus/docs/architecture/composable-suite.md`；Nexus 端亦已備妥 `review: fresh | reviewed` schema、`PATCH /api/docs/:docId/review` 與 `npm run query` CLI。
  - **請確認：** 確認可自訂 schema mapping 格式與 Phase 1（獨立 Reading Mode + `source_doc_id` 同步）優先順序，確認後即可開始實作。
