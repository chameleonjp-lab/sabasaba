import { useEffect, useMemo, useRef, useState } from "react";
import { getLanguage, t } from "@/i18n/runtime";
import ShareButton from "./ShareButton";
import { renderResultPng, type ResultCard } from "./ResultShareImage";
import "./ResultShareControls.css";

const URL_FOR_GAME = "https://chameleonjp-lab.github.io/sabasaba/";
const COPY: Record<string, [string, string, string, string]> = {
  ja: ["結果画像を保存", "Xの投稿画面を開く", "画像を保存し、Xの投稿画面で添付してください。", "結果画像を準備中"],
  en: ["Save result image", "Open X composer", "Save the image, then attach it in X.", "Preparing result image"],
  es: ["Guardar imagen", "Abrir publicación en X", "Guarda la imagen y adjúntala en X.", "Preparando imagen"],
  "pt-BR": ["Salvar imagem", "Abrir publicação no X", "Salve a imagem e anexe-a no X.", "Preparando imagem"],
  "zh-Hans": ["保存结果图片", "打开 X 发帖页", "保存图片后，在 X 发帖时添加。", "正在生成图片"],
  "zh-Hant": ["儲存結果圖片", "開啟 X 發文頁", "儲存圖片後，在 X 發文時附加。", "正在產生圖片"],
  fr: ["Enregistrer l’image", "Ouvrir la publication X", "Enregistrez l’image, puis joignez-la sur X.", "Préparation de l’image"],
  de: ["Ergebnisbild speichern", "X-Beitrag öffnen", "Speichere das Bild und hänge es in X an.", "Bild wird erstellt"],
  ko: ["결과 이미지 저장", "X 게시 화면 열기", "이미지를 저장한 뒤 X에 첨부하세요.", "이미지 준비 중"],
  ru: ["Сохранить результат", "Открыть редактор X", "Сохраните изображение и прикрепите его в X.", "Подготовка изображения"],
  it: ["Salva immagine", "Apri composizione su X", "Salva l’immagine e allegala su X.", "Preparazione immagine"],
  id: ["Simpan gambar hasil", "Buka penulis X", "Simpan gambar lalu lampirkan di X.", "Menyiapkan gambar"],
  tr: ["Sonuç görselini kaydet", "X gönderisini aç", "Görseli kaydedip X'te ekleyin.", "Görsel hazırlanıyor"],
  vi: ["Lưu ảnh kết quả", "Mở trình soạn bài trên X", "Lưu ảnh rồi đính kèm trên X.", "Đang tạo ảnh"],
  th: ["บันทึกภาพผลลัพธ์", "เปิดหน้าสร้างโพสต์ X", "บันทึกภาพแล้วแนบใน X", "กำลังสร้างภาพ"],
};

type Props = { card: ResultCard; contextKey: string; text: string };

export default function ResultShareControls(props: Props) {
  const stamp = JSON.stringify([props.contextKey, props.card]);
  return <ResultSession key={stamp} {...props} stamp={stamp} />;
}

function ResultSession({ stamp, text, contextKey }: Props & { stamp: string }) {
  const card = useMemo(() => (JSON.parse(stamp) as [string, ResultCard])[1], [stamp]);
  const includeDefaultTags = getLanguage() === "ja";
  const [saveLabel, openLabel, instructions, preparing] = COPY[getLanguage()] ?? COPY.en;
  const [ready, setReady] = useState<{ file: File | null; url: string } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    let imageUrl = "";
    active.current = true;
    let valid = true;
    // Drawing must finish before the click so the native sheet retains activation.
    void renderResultPng(card).then(blob => {
      if (!valid) return;
      if (!blob) { setUnavailable(true); return; }
      try {
        imageUrl = URL.createObjectURL(blob);
        let file: File | null = null;
        try { file = new File([blob], "sabasaba-result.png", { type: "image/png" }); } catch { /* Save remains available through the Blob URL. */ }
        setReady({ file, url: imageUrl });
      } catch { setUnavailable(true); }
    });
    return () => {
      active.current = false; valid = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [card]);

  if (unavailable) return <ShareButton className="result-share-action" label={t("Xでシェア")} testId="share-result" contextKey={contextKey} title={card.title} text={text} includeDefaultTags={includeDefaultTags} />;
  const share = async () => {
    if (!ready || locked.current) return;
    const payload = ready.file && { files: [ready.file], text: includeDefaultTags ? `${text}\n#サバサバ #ゲーム制作` : text, url: URL_FOR_GAME };
    locked.current = true; setPending(true);
    try {
      if (!payload || typeof navigator.share !== "function" || !navigator.canShare?.(payload)) {
        setShowFallback(true);
        return;
      }
      await navigator.share(payload);
    } catch (error) {
      if (active.current && (error as { name?: string } | null)?.name !== "AbortError") setShowFallback(true);
    } finally {
      locked.current = false;
      if (active.current) setPending(false);
    }
  };
  return (
    <div className="share-action result-share-action">
      <button className="share-button" type="button" data-testid="share-result" aria-label={ready ? undefined : preparing} aria-busy={!ready || pending} disabled={!ready || pending} onClick={() => void share()}>{t("Xでシェア")}</button>
      {showFallback && ready && <>
        <p className="share-status" role="status">{instructions}</p>
        <a className="share-button result-image-download" data-testid="save-result-image" href={ready.url} download="sabasaba-result.png">{saveLabel}</a>
        <ShareButton label={openLabel} testId="share-result-open-x" contextKey={contextKey} title={card.title} text={text} includeDefaultTags={includeDefaultTags} />
      </>}
    </div>
  );
}
