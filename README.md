# EduFlow · ШМТК-ийн ажлын хяналт

Албан ёсны нэр: **EduFlow**. 

ШМТК гэдэг нь Шинэ Монгол Технологийн Коллеж, өөрөөр хэлбэл энэ системийг ашиглах сургуулийн нэр. Системийн нэр биш.

## Аюулгүй байдал

Энэ систем байгууллагын дотоод мэдээлэл: хүний бүтэц, харьяалал, ачаалал, ажлын үр дүн, зарим тохиолдолд нууц гомдол дамжуулна. Аюулгүй байдал нь функцийн шаардлагаас доошгүй түвшинд байна. Бүх шийдвэр default-deny, эрхгүй хандалт 404/403, нууц мэдээлэл шифрлэгдсэн, аудит лог бүрэн бүтэн байх ёстой. Дэлгэрэнгүй дүрэм, STRIDE загвар, SR-01–SR-15 шалгуурыг [Аюулгүй байдал, эрхийн хяналт ба нийцэл](docs/03-architecture/security-and-compliance.md)-ээс харна. Аюулгүй байдлын шаардлага хангагдахгүй бол системийг нэвтрүүлэхгүй.

ШМТК-ийн багш, ажилтанд ажил хуваарилахын өмнө сул цагийг шалгаж, шийдвэрийг бүртгэн, хүлээн авсан үр дүн хүртэл хянана. S01–S10 хүрээний API (NestJS), web (Next.js), PostgreSQL 16 RLS схем хэрэгжсэн. Dev орчник `docker-compose.yml`, prod орчник `docker-compose.prod.yml` (Caddy + HTTPS).

## Deploy (prod)

```powershell
copy .env.prod.example .env.prod
# .env.prod дээр JWT_SECRET, POSTGRES_PASSWORD, S3_SECRET_KEY, SITE_ADDRESS-ыг бөглөнө.
# Нууц үүсгэх: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec postgres psql -U eduflow -d eduflow_prod -c "SELECT 1"
```

- Migration + цэвэр tenant: `DATABASE_URL`-ыг prod DB рүү зааж `node scripts/migrate.mjs`, дараа нь `node scripts/seed.mjs` (admin invite token нэг удаа хэвлэгдэнэ).
- API нь `app_user` connection-оор ажиллах ёстой (RLS fail-closed); owner буюу superuser ээр холбогдвол RLS тойрно. `DATABASE_URL`-д `app_user` credentials ашиглана.
- Backup: `scripts/backup-db.sh`-г cron-д (өдөр бүр) ажиллуулна; `BACKUP_DIR`, `KEEP_DAYS` env.
- API `NODE_ENV=production` үед 32+ тэмдэгтийн, placeholder бус `JWT_SECRET`-гүй бол эхлэхгүй.

## Хөгжүүлэлтийн суурь хувилбар 2.1 · 2026-12-25

**Эхлэх ажил** — [эхний туршилтын дараалал](docs/05-delivery/roadmap-and-milestones.md#start). Сургуулийн бодит мэдээлэлгүйгээр зохиомол өгөгдлөөр эхлүүлж болно. Хөгжүүлэлтийн эхний үр дүн нь хоосон системд админ нэвтэрч, хоёр нэгж, түр бүлэг байгуулаад өөр нэгжийн гишүүн нэмэх хүсэлтийг батлуулж буй ажилладаг урсгал байна.

| Асуудал | Баримтлах эх сурвалж |
|---|---|
| Ямар боломж эхний хувилбарт орох вэ? | [S01–S10](docs/01-product/prd.md) |
| Хэн шийдэх вэ? | [Эрхийн матриц](docs/01-product/glossary-and-roles.md), [бүтэц](docs/02-domain/governance-and-org-model.md), [батлах дараалал](docs/02-domain/approval-policy-engine.md) |
| Юуг хэрэгжсэн гэж үзэх вэ? | [Хүлээн авах туршилт](docs/05-delivery/testing-and-qa.md) |

Техникийн жишээ болон дараагийн шатны хүснэгт нь S01–S10-ын хүрээг өөрчлөхгүй. SQL нь загвар. Шинэ сан дээр ажиллах migration, автомат тестийг хөгжүүлэлтийн үед үүсгэнэ.

## Админ самбар

[Бүтэц ба бүлгийн редактор](docs/04-ux/ui-wireframes-and-screens.md#admin) эхний хувилбарт орно. Админ сургуулийн бүтцийг хоосноос нь зурж, нэгж, бүлэг, албан тушаал, хүмүүсийн холбоог код болон SQL ашиглахгүйгээр удирдана.

## Эхлээд унших нь

1. [Нэгдсэн шаардлага](docs/01-product/prd.md) нь эхний хувилбарын хамрах хүрээ, шалгуурыг тогтооно.
2. [Шийдвэрийн дараалал](docs/02-domain/approval-policy-engine.md) нь хүсэлт, тушаал, ачааллын зөрчлийг шийднэ.
3. [Нэвтрүүлэхийн өмнөх бүртгэл](docs/06-templates/org-and-policy-presets.md) дэх сургуулийн мэдээллийг баталгаажуулна.
4. [Туршилтын шалгуур](docs/05-delivery/testing-and-qa.md)-аар туршилтын үр дүнг шалгана.

Жишээ нь өөр тэнхимийн багшид тайлан бэлтгүүлэх хүсэлт ирвэл эрхлэгч тухайн долоо хоногийн хичээл, чөлөө, бусад ажлыг хамтад нь харна. Цаг давхардвал шинэ хугацаа санал болгоно. Баталсны дараа багш ажлаа харж, үр дүнгээ илгээнэ. Захиалагч шалгуурыг хангахад ажлыг хаана.

## Баримт бичгийн индекс

- [ШМТК-ийн эрхийн матриц](docs/01-product/glossary-and-roles.md)
- [ШМТК-ийн ажлын хяналтын системийн нэгдсэн шаардлага](docs/01-product/prd.md)
- [Ажлыг батлах дараалал](docs/02-domain/approval-policy-engine.md)
- [ШМТК-ийн бүтэц ба ажил хүлээлцэх](docs/02-domain/governance-and-org-model.md)
- [ШМТК-ийн удирдлагын бүтэц](docs/06-templates/shmtk-organization-structure.md)
- [ШМТК-ийн багш нарын лавлах](docs/06-templates/shmtk-teacher-directory.md)
- [Хурал, хамтын ажиллагаа](docs/02-domain/school-activities-and-collaboration.md)
- [Багш, ажилтны ачааллын тооцоо](docs/02-domain/workload-calculation-engine.md)
- [ШМТК-ийн дотоод API](docs/03-architecture/api-specification.md)
- [Өгөгдлийн Сангийн Схем (Database Schema: PostgreSQL 16)](docs/03-architecture/database-schema.md)
- [Аюулгүй Байдал, Эрхийн Хяналт ба Нийцэл (Security & Compliance)](docs/03-architecture/security-and-compliance.md)
- [Системийн Архитектур (System Architecture)](docs/03-architecture/system-architecture.md)
- [Эхний хувилбарын дэлгэцүүд](docs/04-ux/ui-wireframes-and-screens.md)
- [Хэрэглэгчийн үндсэн урсгал](docs/04-ux/user-flows.md)
- [ШМТК-ийн архитектурын шийдвэрийн бүртгэл](docs/05-delivery/decisions-adr.md)
- [ШМТК-д нэвтрүүлэх дараалал](docs/05-delivery/roadmap-and-milestones.md)
- [ШМТК-ийн хүлээн авах туршилт](docs/05-delivery/testing-and-qa.md)
- [ШМТК-ийн баталгаажуулах мэдээллийн бүртгэл](docs/06-templates/org-and-policy-presets.md)
