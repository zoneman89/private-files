import { Archive, Combine, Crop, Droplets, FileArchive, FileDown, FileImage, FileLock2, FileSignature, FileText, Hash, ImageDown, Images, LayoutGrid, LockOpen, RotateCw, Scissors, Trash2, Wrench, RefreshCw, FileType2, ScanText, FileVideo, Film, Music, Scissors as Cut, ArrowLeftRight, FileSpreadsheet, FilePen, type LucideProps } from "lucide-react";

const ICONS: Record<string, React.ComponentType<LucideProps>> = {
  merge: Combine, split: Scissors, organize: LayoutGrid, rotate: RotateCw, remove: Trash2, compress: FileDown,
  pdf2img: FileImage, images: Images, sign: FileSignature, fill: FileText, watermark: Droplets, numbers: Hash, crop: Crop,
  protect: FileLock2, unlock: LockOpen, repair: Wrench, convert: RefreshCw, shrink: ImageDown, extract: FileArchive, zip: Archive,
  office: FileType2, ocr: ScanText, vcompress: FileVideo, vconvert: Film, vtrim: Cut, vaudio: Music,
  docconv: ArrowLeftRight, pdf2word: FilePen, pdf2excel: FileSpreadsheet,
};
export const ToolIcon = ({ id, ...p }: { id: string } & LucideProps) => { const I = ICONS[id] ?? FileText; return <I {...p} />; };
