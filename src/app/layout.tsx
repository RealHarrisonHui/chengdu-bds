import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import { siteUrl } from "@/lib/runtime";

// rankbid.tattoo's typeface, and a good match for dense numeric UI.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: "Chengdu BDS",
  description:
    "Bid for a sponsor spot on the Chengdu BDS Kelme football kit. Live 3D preview — see exactly how your logo will look before you pay. Funds training fees, kit and registration so nobody pays to play.",
  openGraph: {
    title: "Chengdu BDS — kit auction",
    description:
      "Bid for a sponsor spot on the Chengdu BDS Kelme football kit. Live 3D preview.",
    locale: "en_GB",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en-GB"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
