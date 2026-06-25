import "./styles.css";

export const metadata = {
  title: "News Pulse",
  description: "Live RSS topic clusters plotted as a timeline",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
