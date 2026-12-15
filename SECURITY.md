# Security

[ภาษาไทยอยู่ด้านล่าง](#ภาษาไทย)

## Reporting a vulnerability

Please report security problems privately, not in a public issue: open the **Security** tab of this repository and choose **Report a vulnerability**. You will get an answer within 7 days. Once a fix is released, the report is published with credit to you, unless you'd rather not.

Worth reporting, for example:

- a way for a web page, a file in the data folder or another program to run code through the app
- the app or the mod sending anything off the computer, or reading more than this page says
- a release file that does not match its checksum or attestation

## What the apps and the mod touch

- **The apps** make no network requests of their own. To read your usage they run your installed Claude CLI (`claude -p /usage`), which talks to Anthropic with your existing sign-in. They need no administrator rights and store no passwords or tokens.
- **The mod** runs inside Claude Code. It reads the `HOME`, `OS` and `USERPROFILE` variables and writes usage percentages and busy/waiting/idle states to `~/.quotapet` (Windows) or `~/Library/Application Support/QuotaPet` (macOS). It never reads or writes the text of your chats. The whole mod is `quotapet-usage/hooks/register.ts`.

## Getting a genuine copy

Download only from this repository's **Releases** page. Every file there is built by GitHub Actions from the tagged commit, listed in `SHA256SUMS.txt`, and has a build attestation; the README shows how to check both.

Supported: the latest release only.

---

## ภาษาไทย

### แจ้งช่องโหว่

กรุณาแจ้งแบบส่วนตัว ไม่ใช่ใน issue สาธารณะ: เปิดแท็บ **Security** ของ repo นี้ แล้วเลือก **Report a vulnerability** จะได้คำตอบภายใน 7 วัน เมื่อออกตัวแก้แล้ว จะเผยแพร่รายงานพร้อมให้เครดิตคุณ (ถ้าไม่อยากให้ใส่ชื่อ บอกได้)

ตัวอย่างเรื่องที่ควรแจ้ง

- หน้าเว็บ ไฟล์ในโฟลเดอร์ข้อมูล หรือโปรแกรมอื่น สั่งให้แอปรันโค้ดได้
- แอปหรือ mod ส่งอะไรออกนอกเครื่อง หรืออ่านข้อมูลมากกว่าที่หน้านี้บอก
- ไฟล์ใน Release ไม่ตรงกับ checksum หรือ attestation

### แอปและ mod แตะอะไรบ้าง

- **แอป** ไม่ติดต่ออินเทอร์เน็ตเอง ใช้ Claude CLI ที่ติดตั้งไว้ (`claude -p /usage`) อ่านโควตาผ่านการล็อกอินที่มีอยู่ ไม่ต้องใช้สิทธิ์ admin ไม่เก็บรหัสผ่านหรือโทเคน
- **mod** ทำงานใน Claude Code อ่านตัวแปร `HOME`, `OS`, `USERPROFILE` และเขียนเปอร์เซ็นต์โควตากับสถานะ ทำงาน/รอ/ว่าง ลงใน `~/.quotapet` (Windows) หรือ `~/Library/Application Support/QuotaPet` (macOS) ไม่อ่านและไม่เขียนข้อความในแชต โค้ดทั้งหมดอยู่ใน `quotapet-usage/hooks/register.ts`

### ดาวน์โหลดตัวจริง

ดาวน์โหลดจากหน้า **Releases** ของ repo นี้เท่านั้น ทุกไฟล์ build โดย GitHub Actions จาก commit ที่ติด tag มี checksum ใน `SHA256SUMS.txt` และมี attestation วิธีตรวจอยู่ใน README

รองรับเฉพาะ release ล่าสุด
