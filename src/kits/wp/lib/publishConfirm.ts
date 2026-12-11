// 발행 확인창 문구 — 방식·시각에 더해 어디에(워드프레스/구글 블로그) 어떤 카테고리로 가는지 한 번 더 보여 준다.
export type ConfirmMode = "draft" | "publish" | "schedule";

export type ConfirmInput = {
  mode: ConfirmMode;
  platform: "wordpress" | "blogger";
  /** 예약 시각(한국 시간 입력값 YYYY-MM-DDTHH:mm) */
  when?: string;
  /** 고른 카테고리 번호 */
  picked?: number[];
  /** 불러온 카테고리 목록(못 불러왔으면 null) */
  cats?: { id: number; name: string }[] | null;
};

const MAX_NAMES = 5;

export function categorySummary(picked: number[] = [], cats: ConfirmInput["cats"] = null): string {
  if (picked.length === 0) return "카테고리: 고르지 않음(블로그 기본 카테고리)";
  if (!cats) return `카테고리: ${picked.length}개 선택(이름은 불러오지 못함)`;
  const names = picked.map((id) => cats.find((c) => c.id === id)?.name).filter((n): n is string => !!n);
  const missing = picked.length - names.length;
  const shown = names.slice(0, MAX_NAMES).join(", ");
  const more = names.length > MAX_NAMES ? ` 외 ${names.length - MAX_NAMES}개` : "";
  const gone = missing > 0 ? `${names.length ? " · " : ""}지금 블로그에 없는 카테고리 ${missing}개` : "";
  return `카테고리: ${shown}${more}${gone}`;
}

export function publishConfirmMessage(input: ConfirmInput): string {
  const target = input.platform === "wordpress" ? "워드프레스" : "구글 블로그";
  const head =
    input.mode === "publish"
      ? "지금 바로 공개됩니다. 발행할까요?"
      : input.mode === "schedule"
        ? `${(input.when ?? "").replace("T", " ")}(한국 시간)에 공개되도록 예약할까요?`
        : "블로그에 초안으로 저장할까요?";
  const lines = [head, "", `보낼 곳: ${target}`];
  if (input.platform === "wordpress") lines.push(categorySummary(input.picked, input.cats));
  return lines.join("\n");
}
