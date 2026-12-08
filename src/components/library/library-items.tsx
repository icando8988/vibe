import Link from "next/link";
import type { LibraryItem } from "@/server/library/core";
import { KIND_LABEL, KIND_MARK, REF_KIND_OPTIONS, daysLeft, formatBytes, formatDate } from "./format";
import { TrashActions } from "./trash-actions";
import { LibraryItemActions } from "./item-actions";

const refLabel = (item: LibraryItem) => (item.section === "reference" ? `레퍼런스${item.refKind ? ` · ${REF_KIND_OPTIONS.find((k) => k.key === item.refKind)?.label ?? ""}` : ""}` : "일반");

/** 미리보기 칸: 서명된 작은 그림이 있으면 그림, 없으면(heic·지도·문서·압축) 기호+확장자. 꾸밈이라 낭독에서 뺀다(제목이 링크 이름). */
export function LibraryThumb({ item, small = false }: { item: LibraryItem; small?: boolean }) {
  if (item.thumbUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- 10분 서명 주소라 next/image 캐시를 쓰지 않는다
    return <span className={small ? "ds-lib-thumb ds-lib-thumb--small" : "ds-lib-thumb"} aria-hidden="true"><img src={item.thumbUrl} alt="" loading="lazy" decoding="async" /></span>;
  }
  return (
    <span className={small ? "ds-lib-thumb ds-lib-thumb--icon ds-lib-thumb--small" : "ds-lib-thumb ds-lib-thumb--icon"} aria-hidden="true">
      <span className="ds-lib-thumb-mark">{KIND_MARK[item.kind]}</span>
      {small ? null : <span className="ds-lib-thumb-ext">{item.ext.toUpperCase()}</span>}
    </span>
  );
}

function Tags({ item, tagHref }: { item: LibraryItem; tagHref: (tag: string) => string }) {
  if (item.tags.length === 0) return null;
  return (
    <ul className="ds-lib-tags" aria-label={`${item.title} 태그`}>
      {item.tags.map((t) => <li key={t}><Link href={tagHref(t)} aria-label={`태그 #${t}로 거르기`}>#{t}</Link></li>)}
    </ul>
  );
}

export function LibraryCard({ item, tagHref }: { item: LibraryItem; tagHref: (tag: string) => string }) {
  return (
    <li className="ds-lib-card">
      <Link className="ds-lib-card-link" href={`/admin/library/${encodeURIComponent(item.id)}`}>
        <LibraryThumb item={item} />
        <span className="ds-lib-card-body">
          <span className="ds-lib-card-title">{item.title}</span>
          <span className="ds-lib-card-meta">
            <span className="ds-lib-ext">{item.ext.toUpperCase()}</span> <span className="ds-nowrap">{formatBytes(item.byteSize)} ·</span> <span className="ds-nowrap">{formatDate(item.createdAt)}</span>
          </span>
        </span>
      </Link>
      <Tags item={item} tagHref={tagHref} />
      {item.deletedAt && item.purgeAt ? (
        <div className="ds-lib-card-trash">
          <p>{daysLeft(item.purgeAt)}일 뒤 자동 삭제</p>
          <TrashActions id={item.id} title={item.title} compact />
        </div>
      ) : (
        <LibraryItemActions id={item.id} title={item.title} ext={item.ext} />
      )}
    </li>
  );
}

/** 표 보기: 좁은 폭에서는 표 칸만 옆으로 밀어 본다(문서 전체는 넘치지 않음). */
export function LibraryTable({ items, tagHref }: { items: LibraryItem[]; tagHref: (tag: string) => string }) {
  const trash = items.some((x) => x.deletedAt);
  return (
    <div className="ds-lib-table-wrap" role="region" aria-label="자료 표" tabIndex={0}>
      <table className="ds-lib-table">
        <thead>
          <tr>
            <th scope="col"><span className="ds-visually-hidden">미리보기</span></th>
            <th scope="col">제목</th>
            <th scope="col">구분</th>
            <th scope="col">형식</th>
            <th scope="col">크기</th>
            <th scope="col">{trash ? "자동 삭제" : "올린 날"}</th>
            <th scope="col">{trash ? "동작" : "태그·동작"}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td><LibraryThumb item={item} small /></td>
              <th scope="row"><Link href={`/admin/library/${encodeURIComponent(item.id)}`}>{item.title}</Link></th>
              <td>{refLabel(item)}</td>
              <td>{item.ext.toUpperCase()} <span className="ds-muted">{KIND_LABEL[item.kind]}</span></td>
              <td className="ds-nowrap">{formatBytes(item.byteSize)}</td>
              <td className="ds-nowrap">{item.deletedAt && item.purgeAt ? `${daysLeft(item.purgeAt)}일 뒤` : formatDate(item.createdAt)}</td>
              <td>{item.deletedAt ? <TrashActions id={item.id} title={item.title} compact /> : <><Tags item={item} tagHref={tagHref} /><LibraryItemActions id={item.id} title={item.title} ext={item.ext} /></>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
