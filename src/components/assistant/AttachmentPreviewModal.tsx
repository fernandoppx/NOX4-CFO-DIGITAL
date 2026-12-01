import React, { useEffect, useState } from 'react';
import { X, FileText, ExternalLink, Loader2, AlertCircle, Paperclip } from 'lucide-react';
import { createAttachmentSignedUrl } from '../../lib/assistantClient';

interface AttachmentPreviewModalProps {
  isOpen: boolean;
  storagePath: string | null;
  title?: string;
  onClose: () => void;
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({
  isOpen,
  storagePath,
  title = 'Comprovante anexado',
  onClose,
}) => {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    if (!isOpen || !storagePath) {
      setSignedUrl(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    createAttachmentSignedUrl(storagePath, 300)
      .then((url) => {
        if (mounted) {
          setSignedUrl(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err?.message || 'Não foi possível carregar o anexo.');
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [isOpen, storagePath]);

  if (!isOpen || !storagePath) return null;

  const isPdf = storagePath.toLowerCase().endsWith('.pdf');
  const isImage = /\.(jpe?g|png|heic|heif|webp)$/i.test(storagePath);

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-[70] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-5 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-600 border border-blue-100">
              <Paperclip className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-800 font-heading truncate">{title}</h3>
              <p className="text-[11px] text-slate-500">Armazenamento privado protegido por organização</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto min-h-[260px] flex items-center justify-center bg-slate-50 rounded-xl border border-slate-200 p-3">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>Gerando acesso seguro ao comprovante...</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-2 text-center p-4">
              <AlertCircle className="w-6 h-6 text-rose-500" />
              <p className="text-xs text-rose-700 font-medium">{error}</p>
            </div>
          ) : signedUrl && isImage ? (
            <img
              src={signedUrl}
              alt={title}
              className="max-h-[60vh] w-auto rounded-lg object-contain shadow-xs"
            />
          ) : signedUrl && isPdf ? (
            <iframe
              src={signedUrl}
              title={title}
              className="w-full h-[60vh] rounded-lg border border-slate-200 bg-white"
            />
          ) : signedUrl ? (
            <div className="flex flex-col items-center gap-3 p-6 text-center">
              <FileText className="w-10 h-10 text-blue-600" />
              <p className="text-xs text-slate-600">Arquivo disponível para download seguro:</p>
              <a
                href={signedUrl}
                download
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Baixar arquivo</span>
              </a>
            </div>
          ) : null}
        </div>

        {signedUrl && (
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-400">Link temporário expira em 5 minutos</span>
            <a
              href={signedUrl}
              download
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Baixar cópia</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
