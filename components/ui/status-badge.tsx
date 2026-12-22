import { Badge } from "@/components/ui/badge";
import {
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Clock,
  Sparkles,
  UserCheck,
  Cog,
} from "lucide-react";

export function ValidationStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "verified":
      return (
        <Badge variant="verified">
          <CheckCircle2 className="h-3 w-3" />
          Verified
        </Badge>
      );
    case "needs_review":
      return (
        <Badge variant="warning">
          <AlertTriangle className="h-3 w-3" />
          Needs Review
        </Badge>
      );
    case "quarantined":
      return (
        <Badge variant="danger">
          <ShieldAlert className="h-3 w-3" />
          Quarantined
        </Badge>
      );
    case "incomplete":
      return (
        <Badge variant="info">
          <Clock className="h-3 w-3" />
          Incomplete
        </Badge>
      );
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

export function AuditMethodBadge({ method }: { method: string }) {
  switch (method) {
    case "deterministic":
      return (
        <Badge variant="secondary">
          <Cog className="h-3 w-3" />
          Deterministic
        </Badge>
      );
    case "ai_assisted":
      return (
        <Badge variant="info">
          <Sparkles className="h-3 w-3" />
          AI Advisory
        </Badge>
      );
    case "human_approved":
      return (
        <Badge variant="verified">
          <UserCheck className="h-3 w-3" />
          Human Approved
        </Badge>
      );
    case "human_manual":
      return (
        <Badge variant="default">
          <UserCheck className="h-3 w-3" />
          Human Edited
        </Badge>
      );
    default:
      return <Badge variant="outline">{method}</Badge>;
  }
}

export function ReviewTypeBadge({ itemType }: { itemType: string }) {
  switch (itemType) {
    case "price_conflict":
      return <Badge variant="warning">Price Conflict</Badge>;
    case "attribute_conflict":
      return <Badge variant="warning">Attribute Conflict</Badge>;
    case "ambiguous_duplicate":
      return <Badge variant="info">Ambiguous Match</Badge>;
    case "critical_outlier":
      return <Badge variant="danger">Critical Outlier</Badge>;
    case "missing_or_invalid_field":
      return <Badge variant="secondary">Missing / Invalid Field</Badge>;
    default:
      return <Badge variant="outline">{itemType}</Badge>;
  }
}
