import { Button } from "@mantine/core";
import { IconArrowLeft } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";

/** "Назад" above the content of a page that has no menu item (spec 10). */
export function BackButton({ parent }: { parent: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { key } = useLocation();

  // "default" is the first entry of the history: there is no earlier page in the app.
  const back = () => void (key === "default" ? navigate(parent, { replace: true }) : navigate(-1));

  return (
    <Button
      variant="subtle"
      color="gray"
      size="compact-sm"
      mb="md"
      ml={-8}
      leftSection={<IconArrowLeft size={16} />}
      onClick={back}
    >
      {t("nav.back")}
    </Button>
  );
}
