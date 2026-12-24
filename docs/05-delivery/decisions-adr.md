# ШМТК-ийн архитектурын шийдвэрийн бүртгэл

> [ШМТК-ийн нэгдсэн шаардлага](../01-product/prd.md) болон [шийдвэрийн дараалал](../02-domain/approval-policy-engine.md) мөрдөнө. Техникийн лавлах дахь tenant нь ганц сургуулийн дотоод бүртгэл. Нэмэлт модулиудыг эхний шатанд идэвхжүүлэхгүй.


## ADR-001. Нэг сургууль

Нэг суурилуулалт, нэг өгөгдлийн сан, сургуулийн нэг бүртгэл ашиглана. Одоогийн SQL загварын tenant_id нь тогтмол дотоод түлхүүр. Байгууллага сонгох, платформын админ, төлбөрийн үйлчилгээ үүсгэхгүй. Нэгжийн эрхийг тусад нь шалгана.

## ADR-003. Нэг журам

Батлах дараалал нэг хувилбартай. Админ самбараас бүтэц, бүлэг, харьяалал, баталсан цагийн параметрүүдийг өөрчилнө. Батлах дарааллын алгоритм засах дэлгэц шаардахгүй. Шийдвэр бүрд мөрдсөн дүрмийн хувилбар, тооцоог хадгална.

### `ADR-002`: Байгууллагын мод хадгалах: `Closure Table` (`org_unit_closure`)
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** Хязгааргүй гүнтэй мод дээр "бүх дэд нэгж", "эцэг–хүү хамаарал (`scope_relation`)", цикл шалгах үйлдэл байнга дуудагдана.
- **Шийдвэр:** `org_units.parent_id` + `org_unit_closure(tenant_id, ancestor_id, descendant_id, depth)`.
- **Татгалзсан хувилбарууд:**
  - *Зөвхөн Adjacency List + Recursive CTE:* Гүн/том мод болон олон join дээр удаан.
  - *`ltree`:* Нэгжийн ID өөрчлөх/зөөх үед label escape болон UUID тэмдэгт хязгаар төвөгтэй.
- **Үр дагавар:** Read/policy eval маш хурдан (`O(1)` join); харин `move unit` үед transaction дотор closure-ийг шинэчилнэ (модны бүтэц өөрчлөлт нь уншилтаас 1000× цөөн тул маш сайн trade-off).

### `ADR-004`: Хосолсон, Цаг хугацааны тархалттай Ачааллын Загвар (`Hybrid Time-Phased`)
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** Багш/ажилтны бодит ачааллыг цаг, эрэмбийн жин, даалгаврын тоо, суурь хичээлийн цаг болон хугацааны урттай уялдуулж тооцох шаардлагатай.
- **Шийдвэр:** $U = \alpha U^{\text{hrs}} + (1 - \alpha) L^{\text{cnt}}$ (`default α = 0.75`), time-phased spread across working days, `Active + Reserved + Proposed` 3 давхарга, PostgreSQL `workload_snapshots` кэш + `DECIDE` үед fresh read.
- **Үр дагавар:** Админ `α = 1.0` эсвэл `0.0` болгоод цэвэр цагийн / цэвэр тооны горим руу ч шууд шилжүүлж болно.

### `ADR-005`: Modular Monolith + Async Worker (Microservices биш)
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** `Org`, `Policy`, `Task`, `Approval`, `Workload` нь хатуу ACID transaction шаардана; MVP багийн хэмжээ жижиг (`4–5` хүн).
- **Шийдвэр:** NestJS modular monolith (`apps/api`) + тусдаа process BullMQ worker (`apps/worker`) нэг codebase/repo-д.
- **Үр дагавар:** Нэвтрүүлэх, дибаг хийх энгийн; ачаалал өсөхөд worker эсвэл API-г тус тусдаа масштаблаж болно.

### `ADR-006`: Auth: Short-lived JWT + Rotating Opaque Refresh Cookie
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** XSS болон token хулгайлагдах эрсдэлийг бууруулж, сессийг шууд хүчингүй болгох (`logout`, `deactivate`) шаардлагатай.
- **Шийдвэр:** Memory-д хадгалах `15 min` JWT access token + `HttpOnly; Secure; SameSite=Lax` cookie-д opaque rotating refresh token (DB-д SHA-256 hash).
- **Үр дагавар:** `localStorage`-д JWT хадгалахгүй; refresh reuse илэрвэл session гинжийг тэр чигээр нь хүчингүй болгоно.

### `ADR-007`: Зэрэг үйлдлийн хамгаалалт: Optimistic Locking (`version`)
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** Хоёр менежер (эсвэл менежер + орлон гүйцэтгэгч) нэг хүсэлтийг зэрэг шийдвэрлэхээс сэргийлэх.
- **Шийдвэр:** `UPDATE ... SET version = version + 1 WHERE id = $1 AND version = $2`; affected rows = `0` бол `409 VERSION_CONFLICT`.
- **Үр дагавар:** Pessimistic lock-той харьцуулахад deadlock эрсдэлгүй, throughput өндөр.

### `ADR-008`: Найдвартай эвент хүргэлт: Transactional Outbox Pattern
- **Төлөв:** Батлагдсан (`Accepted`)
- **Шалтгаан:** DB transaction `COMMIT` болсон ч Redis/Email түр унаснаас мэдэгдэл эсвэл SLA timer алдагдах (`dual-write problem`) ёсгүй.
- **Шийдвэр:** `outbox_events` хүснэгтэд бизнесийн өөрчлөлттэй **нэг transaction**-д бичиж, relay worker-ээр BullMQ руу дамжуулна. Бүх consumer idempotent байна.
- **Үр дагавар:** At-least-once delivery баталгаатай.
