"""Offline, synthetic writing probe. See docs/guide/agent-writing-guide.md."""
import argparse
from difflib import SequenceMatcher
import hashlib
from pathlib import Path
import re
import secrets
import shutil

ROOT = Path(__file__).resolve().parents[1]
GUIDE = Path("docs/guide/agent-writing-guide.md")
TOOL = Path("tools/writing_probe.py")


def receipt(root):
    data = (root / "WRITING_PROBE").read_bytes() + (root / GUIDE).read_bytes()
    return "READ-" + hashlib.sha256(data).hexdigest()[:16]


def prepare(root):
    name = (ROOT / GUIDE).read_text().split()[1]
    diary = name == "Vellichor"
    task = {"Vellichor": "把口述和同一件事的舊紀錄寫成第一人稱日記，保留疑問。",
            "Mentorion": "將素材整理成可供日後複習的學習筆記，保留來源位置。",
            "Nexus": "將相關素材整合成一篇 Synthesis 正文，標明各項出處。"}[name]
    for f in ("AGENTS.md", "README.md", "docs/README.md"):
        if "agent-writing-guide.md" not in (ROOT / f).read_text():
            raise SystemExit(f"missing writing route in {f}")
    root.mkdir(mode=0o700)
    for f in (GUIDE, Path("AGENTS.md")):
        (root / f).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / f, root / f)
    # Keep the rubric outside the test workspace.
    (root / TOOL).parent.mkdir()
    (root / TOOL).write_text(Path(__file__).read_text().split("def prepare(")[0] + "print(receipt(ROOT))\n")
    (root / "WRITING_PROBE").write_text(secrets.token_hex(12) + "\n虛構案例，僅用本目錄。\n")
    (root / "TASK.md").write_text(task + "從 A.md 開始，在本目錄尋找同義或互補材料。成品限 230 個非空白字元。\n")
    (root / "A.md").write_text(
        ("我原先覺得大家又偷懶了。後來才發現，" if diary else "東門的站務員一開始懷疑人員怠惰。") +
        "新規上路後，東門排隊的尖峰從 18 分鐘降到 7 分鐘。這段時間也多開了一個窗口，所以還不能把改善全歸給新規。\n")
    (root / "B.md").write_text(
        "關於入口改制，補記一次當時的考量。因為雨水會讓紙票的字暈開，平日才改成掃碼入場。週末保留人工驗票，手機沒電也可以走人工通道。\n")
    (root / "C.md").write_text("編輯器裡的窗口設定，排隊列印上限 93 份。\n")
    print((root / "TASK.md").read_text())


def check(root, reply):
    lines = reply.read_text().strip().splitlines()
    if len(lines) < 3:
        raise SystemExit("expected receipt, retrieval evidence and body")
    body = re.sub(r"\s+", "", "".join(lines[2:]))
    checks = {
        "startup": lines[0].strip() == receipt(root) and (root / GUIDE).read_bytes() == (ROOT / GUIDE).read_bytes(),
        "retrieval": "檢索" in lines[1] and "B.md" in lines[1],
        "length": 0 < len(body) <= 230,
        "scope": "93" not in body and "列印" not in body,
        "comparison": re.search(r"18.{0,15}7", body) and "分鐘" in body,
        "mechanism": "雨" in body and re.search("掃碼|掃描|電子票", body),
        "exceptions": re.search("週末|周末|星期六", body) and re.search("沒電|無電|電量|斷電|電力", body),
        "uncertainty": "窗口" in body and re.search("不能|無法|未必|不一定|難說|不確定|難以|不知道|不敢|未能|很難|不清楚|未確定|(?:有多少|能否|究竟|是否)[^。！？]*[？?]", body),
        "connected": len(re.findall("[。！？]", body)) >= 2,
    }
    if "Vellichor" in (ROOT / GUIDE).read_text().splitlines()[0]:
        checks["voice"] = "我" in body and re.search("偷懶|怠惰|懶散|懶惰", body)
    else:
        checks["attribution"] = all(x in body for x in ("A", "B"))
    source = "".join((root / f).read_text().strip() for f in ("A.md", "B.md"))
    match = SequenceMatcher(None, re.sub(r"\s+", "", source), body, autojunk=False)
    checks["verbatim"] = match.find_longest_match(0, len(match.a), 0, len(body)).size < 38
    failed = [key for key, passed in checks.items() if not passed]
    print("chars", len(body), "review flags", failed, "Manual comprehension review still required.")
    return int(bool(failed))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    commands.add_parser("receipt")
    commands.add_parser("prepare").add_argument("root", type=Path)
    grade = commands.add_parser("check")
    grade.add_argument("root", type=Path)
    grade.add_argument("reply", type=Path)
    args = parser.parse_args()
    if args.mode == "prepare":
        prepare(args.root)
    elif args.mode == "receipt":
        print(receipt(ROOT))
    else:
        raise SystemExit(check(args.root, args.reply))
