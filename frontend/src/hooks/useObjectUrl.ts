import { useEffect, useState } from "react";

export function useObjectUrl(arquivo: File | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!arquivo) {
      setUrl(null);
      return;
    }

    const proximaUrl = URL.createObjectURL(arquivo);
    setUrl(proximaUrl);

    return () => {
      URL.revokeObjectURL(proximaUrl);
    };
  }, [arquivo]);

  return url;
}
