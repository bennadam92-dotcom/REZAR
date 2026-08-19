import type { ReactNode } from "react";

export const metadata = { title: "Rezar" };

/** Racine minimale. Les tableaux de bord agence et commerce arrivent à
 *  l'étape 4 : la marque est résolue par domaine, jamais codée en dur. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr-CA">
      <body>{children}</body>
    </html>
  );
}
