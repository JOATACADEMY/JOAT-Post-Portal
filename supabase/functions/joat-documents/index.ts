
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const BUCKET = "joat-document-exchange";

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  throw new Error("Server configuration is missing.");
}

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const MAX_FILE = 10 * 1024 * 1024;
const MAX_BATCH = 20 * 1024 * 1024;
const MAX_RECIPIENTS = 30;
const EXPIRY_HOURS = 48;

const allowedTypes = [
  "attendance",
  "assessment",
  "behaviour",
  "question",
  "prepared",
  "marked",
  "report",
];

type Account = {
  id: string;
  account_name: string;
  reference_id: string;
  is_admin: boolean;
  is_suspended: boolean;
  can_publish_exams?: boolean;
};

type SessionAuth = {
  session: {
    id: string;
    account_id: string;
    expires_at: string;
  };
  account: Account;
  serverNow: Date;
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

// Log database details privately.
// Never expose raw database errors to the browser.
function logDbError(context: string, error: unknown) {
  const e = error as {
    code?: string;
    message?: string;
    details?: string;
    hint?: string;
  };

  console.error(context, {
    code: e?.code || null,
    message: e?.message || String(error),
    details: e?.details || null,
    hint: e?.hint || null,
  });
}

// Always obtain authoritative time from PostgreSQL.
async function getServerNow(): Promise<Date> {
  const { data, error } = await db.rpc("portal_server_now");

  if (error) {
    logDbError("Database clock lookup failed:", error);
    throw new Error("Could not verify server time.");
  }

  const timestamp = new Date(data);

  if (!data || !Number.isFinite(timestamp.getTime())) {
    throw new Error("The database returned an invalid timestamp.");
  }

  return timestamp;
}

function safeFilename(name: string) {
  return name
    .replace(/[^\w.\-() ]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 150) || "document";
}

function uniqueReferences(value: string) {
  const refs = value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);

  return [...new Set(refs)];
}

async function digest(value: string) {
  const result = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );

  return Array.from(new Uint8Array(result))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Verify the session using database time.
async function getSession(req: Request): Promise<SessionAuth | null> {
  const authorization = req.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  const token = match?.[1];

  if (!token || token.length > 256) {
    return null;
  }

  const tokenHash = await digest(token);
  const serverNow = await getServerNow();

  const { data: session, error: sessionError } = await db
    .from("portal_sessions")
    .select("id,account_id,expires_at")
    .eq("token_hash", tokenHash)
    .gt("expires_at", serverNow.toISOString())
    .maybeSingle();

  if (sessionError) {
    logDbError("Session lookup failed:", sessionError);
    throw new Error("Could not verify the login session.");
  }

  if (!session) {
    return null;
  }

  const { data: account, error: accountError } = await db
    .from("portal_accounts")
    .select("id,account_name,reference_id,is_admin,is_suspended,can_publish_exams")
    .eq("id", session.account_id)
    .maybeSingle();

  if (accountError) {
    logDbError("Account lookup failed:", accountError);
    throw new Error("Could not verify the account.");
  }

  if (!account || account.is_suspended) {
    return null;
  }

  return {
    session,
    account: account as Account,
    serverNow,
  };
}

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function isPdf(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return false;
  if (name.endsWith(".pdf")) {
    return !file.type || file.type === "application/pdf" || file.type === "application/octet-stream";
  }
  return file.type === "application/pdf";
}

function isXlsx(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || name.endsWith(".html") || name.endsWith(".htm")) return false;
  if (name.endsWith(".xlsx")) {
    return !file.type || file.type === XLSX_MIME || file.type === "application/octet-stream";
  }
  return file.type === XLSX_MIME;
}

function isHtml(file: File) {
  const name = file.name.toLowerCase();
  if (!name.endsWith(".html") && !name.endsWith(".htm")) return false;
  return !file.type || file.type === "text/html" || file.type === "application/octet-stream";
}

function validFile(file: File, type: string) {
  if (type === "question") return isHtml(file);
  if (["prepared", "marked", "report"].includes(type)) return isPdf(file);
  return isXlsx(file);
}

async function validFileContent(file: File, type: string) {
  if (type === "question" && isHtml(file)) {
    const text = (await file.slice(0, 4096).text()).replace(/^\uFEFF/, "").trimStart();
    return /<(?:!doctype\s+html|html|head|body)\b/i.test(text);
  }
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (isPdf(file)) {
    return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  }
  if (isXlsx(file)) {
    return bytes.length >= 4 &&
      bytes[0] === 0x50 && bytes[1] === 0x4b &&
      bytes[2] === 0x03 && bytes[3] === 0x04;
  }
  return false;
}

// Upload a document batch.
async function uploadBatch(
  accountId: string,
  form: FormData,
  serverNow: Date,
) {
  const type = String(form.get("type") || "");
  const targetText = String(form.get("targets") || "");
  const references = uniqueReferences(targetText);

  const files = form.getAll("files").filter(
    (item): item is File => item instanceof File && item.size > 0,
  );

  if (!allowedTypes.includes(type)) {
    return json({ error: "Invalid document type." }, 400);
  }

  if (references.length < 1 || references.length > MAX_RECIPIENTS) {
    return json({
      error: "A batch must have between 1 and 30 unique recipients.",
    }, 400);
  }

  if (files.length < 1) {
    return json({ error: "Select at least one document." }, 400);
  }

  if (files.some((file) => !validFile(file, type))) {
    return json({
      error: type === "question"
        ? "Examination questions must be HTML files (.html or .htm)."
        : ["prepared", "marked", "report"].includes(type)
        ? "This document category accepts PDF files only."
        : "This document category accepts XLSX files only.",
    }, 400);
  }

  const contentChecks = await Promise.all(files.map((file) => validFileContent(file, type)));
  if (contentChecks.some((valid) => !valid)) {
    return json({
      error: type === "question"
        ? "One or more examination question files do not contain valid HTML content."
        : "One or more files do not contain valid PDF or XLSX file data.",
    }, 400);
  }

  if (files.some((file) => file.size > MAX_FILE)) {
    return json({
      error: "Each document must be 10 MiB or smaller.",
    }, 413);
  }

  const totalSize = files.reduce((sum, file) => sum + file.size, 0);

  if (totalSize > MAX_BATCH) {
    return json({
      error: "The combined document size cannot exceed 20 MiB.",
    }, 413);
  }

  if (
    (type === "marked" || type === "report") &&
    (
      files.length !== references.length ||
      files.some((file) => !isPdf(file))
    )
  ) {
    return json({
      error:
        "For marked scripts and report cards, select exactly one PDF for each recipient, in the same order as the Reference IDs.",
    }, 400);
  }

  if (
    ["prepared", "marked", "report"].includes(type) &&
    files.some((file) => !isPdf(file))
  ) {
    return json({
      error: "This document category accepts PDF files only.",
    }, 400);
  }

  if (type === "question" && files.some((file) => !isHtml(file))) {
    return json({ error: "Examination questions must be HTML files." }, 400);
  }

  if (
    ["attendance", "assessment", "behaviour"].includes(type) &&
    files.some((file) => !isXlsx(file))
  ) {
    return json({
      error: "This document category accepts XLSX files only.",
    }, 400);
  }

  const { data: recipients, error: recipientError } = await db
    .from("portal_accounts")
    .select("id,reference_id,is_suspended")
    .in("reference_id", references);

  if (recipientError) {
    logDbError("Recipient lookup failed:", recipientError);
    throw new Error("Could not verify recipient accounts.");
  }

  if (!recipients || recipients.length !== references.length) {
    return json({
      error: "One or more recipient Reference IDs do not exist.",
    }, 400);
  }

  if (recipients.some((recipient) => recipient.is_suspended)) {
    return json({
      error: "One or more recipient accounts are suspended.",
    }, 400);
  }

  type RecipientRecord = {
    id: string;
    reference_id: string;
    is_suspended: boolean;
  };
  const recipientRows = recipients as RecipientRecord[];
  const recipientMap = new Map<string, RecipientRecord>(
    recipientRows.map((recipient): [string, RecipientRecord] => [
      recipient.reference_id,
      recipient,
    ]),
  );

  const orderedRecipients: RecipientRecord[] = references.map(
    (ref) => recipientMap.get(ref)!,
  );

  const expiresAt = new Date(
    serverNow.getTime() + EXPIRY_HOURS * 60 * 60 * 1000,
  ).toISOString();

  const { data: batch, error: batchError } = await db
    .from("portal_batches")
    .insert({
      sender_id: accountId,
      document_type: type,
      recipient_count: references.length,
      total_size_bytes: totalSize,
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (batchError || !batch) {
    if (batchError) {
      logDbError("Batch creation failed:", batchError);
    }

    throw new Error("Could not create the document batch.");
  }

  const uploadedPaths: string[] = [];

  try {
    let documentCount = 0;

    // Insert each document separately so its exact returned ID
    // is immediately associated with the correct recipient.
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const filename = safeFilename(file.name);

      const path =
        `${accountId}/${batch.id}/${crypto.randomUUID()}-${filename}`;

      const mimeType = type === "question"
        ? "text/html"
        : isPdf(file) ? "application/pdf" : XLSX_MIME;

      const { error: storageError } = await db.storage
        .from(BUCKET)
        .upload(path, file, {
          contentType: mimeType,
          upsert: false,
        });

      if (storageError) {
        logDbError("Document storage upload failed:", storageError);
        throw new Error("A document could not be uploaded.");
      }

      uploadedPaths.push(path);

      const { data: document, error: documentError } = await db
        .from("portal_documents")
        .insert({
          batch_id: batch.id,
          sender_id: accountId,
          storage_path: path,
          original_filename: filename,
          mime_type: mimeType,
          size_bytes: file.size,
          document_type: type,
          expires_at: expiresAt,
        })
        .select("id")
        .single();

      if (documentError || !document) {
        if (documentError) {
          logDbError("Document record creation failed:", documentError);
        }

        throw new Error("Could not save a document record.");
      }

      const assignedRecipients =
        type === "marked" || type === "report"
          ? [orderedRecipients[i]]
          : orderedRecipients;

      const deliveryRows = assignedRecipients.map((recipient) => ({
        batch_id: batch.id,
        document_id: document.id,
        sender_id: accountId,
        recipient_id: recipient.id,
      }));

      const { error: deliveryError } = await db
        .from("portal_deliveries")
        .insert(deliveryRows);

      if (deliveryError) {
        logDbError("Recipient delivery creation failed:", deliveryError);
        throw new Error("Could not create recipient deliveries.");
      }

      documentCount++;
    }

    const { error: auditError } = await db
      .from("portal_audit_logs")
      .insert({
        actor_id: accountId,
        action: "documents_sent",
        target_type: "batch",
        target_id: batch.id,
        details: {
          document_count: documentCount,
          recipient_count: references.length,
          document_type: type,
          total_size_bytes: totalSize,
        },
      });

    if (auditError) {
      logDbError("Document audit logging failed:", auditError);
    }

    return json({
      success: true,
      batch_id: batch.id,
      document_count: documentCount,
      recipient_count: references.length,
      total_size_bytes: totalSize,
      expires_at: expiresAt,
    });
  } catch (error) {
    if (uploadedPaths.length) {
      const { error: cleanupError } = await db.storage
        .from(BUCKET)
        .remove(uploadedPaths);

      if (cleanupError) {
        logDbError("Failed to clean up uploaded files:", cleanupError);
      }
    }

    const { error: batchCleanupError } = await db
      .from("portal_batches")
      .delete()
      .eq("id", batch.id);

    if (batchCleanupError) {
      logDbError("Failed to clean up document batch:", batchCleanupError);
    }

    throw error;
  }
}

// List incoming or outgoing documents.
// Expired and recalled documents are not displayed.
async function listDocuments(
  accountId: string,
  direction: string,
  serverNow: Date,
) {
  const isIncoming = direction === "incoming";

  if (!isIncoming && direction !== "outgoing") {
    return json({ error: "Invalid document list." }, 400);
  }

  let query = db
    .from("portal_deliveries")
    .select(
      "id,batch_id,document_id,sender_id,recipient_id,status,created_at,received_at,deleted_at",
    )
    .neq("status", "deleted")
    .order("created_at", { ascending: false })
    .limit(500);

  query = isIncoming
    ? query.eq("recipient_id", accountId)
    : query.eq("sender_id", accountId);

  const { data: deliveries, error } = await query;

  if (error) {
    logDbError("Document delivery query failed:", error);
    throw new Error("Could not load document deliveries.");
  }

  if (!deliveries?.length) {
    return json({ success: true, documents: [] });
  }

  const documentIds = [...new Set(
    deliveries.map((delivery) => delivery.document_id),
  )];

  const accountIds = [...new Set(
    deliveries.map((delivery) =>
      isIncoming ? delivery.sender_id : delivery.recipient_id
    ),
  )];

  const [
    { data: documents, error: documentsError },
    { data: accounts, error: accountsError },
  ] = await Promise.all([
    db.from("portal_documents")
      .select(
        "id,batch_id,original_filename,mime_type,size_bytes,document_type,created_at,expires_at",
      )
      .in("id", documentIds)
      .gt("expires_at", serverNow.toISOString()),

    db.from("portal_accounts")
      .select("id,account_name,reference_id")
      .in("id", accountIds),
  ]);

  if (documentsError) {
    logDbError("Document details query failed:", documentsError);
    throw new Error("Could not load document details.");
  }

  if (accountsError) {
    logDbError("Other account details query failed:", accountsError);
    throw new Error("Could not load document details.");
  }

  type ListedDocument = {
    id: string;
    batch_id: string;
    original_filename: string;
    mime_type: string;
    size_bytes: number;
    document_type: string;
    created_at: string;
    expires_at: string;
  };
  type ListedAccount = {
    id: string;
    account_name: string;
    reference_id: string;
  };
  const documentRows = (documents || []) as ListedDocument[];
  const accountRows = (accounts || []) as ListedAccount[];
  const documentMap = new Map<string, ListedDocument>(
    documentRows.map((item): [string, ListedDocument] => [item.id, item]),
  );

  const accountMap = new Map<string, ListedAccount>(
    accountRows.map((item): [string, ListedAccount] => [item.id, item]),
  );

  const batchIds = [...new Set(
    (documents || []).map((document) => document.batch_id),
  )];

  const { data: batches, error: batchError } = batchIds.length
    ? await db.from("portal_batches")
      .select("id,status")
      .in("id", batchIds)
      .eq("status", "active")
    : { data: [], error: null };

  if (batchError) {
    logDbError("Document batch status query failed:", batchError);
    throw new Error("Could not verify document availability.");
  }

  const activeBatchIds = new Set<string>(
    ((batches || []) as Array<{ id: string }>).map((batch) => batch.id),
  );

  const results = deliveries.flatMap((delivery) => {
    const document = documentMap.get(delivery.document_id);

    const otherAccount = accountMap.get(
      isIncoming ? delivery.sender_id : delivery.recipient_id,
    );

    if (
      !document ||
      !otherAccount ||
      !activeBatchIds.has(document.batch_id)
    ) {
      return [];
    }

    return [{
      ...delivery,
      document,
      other_account: otherAccount,
    }];
  });

  return json({ success: true, documents: results });
}

// Secure document download.
async function downloadDocument(
  accountId: string,
  documentId: string,
  serverNow: Date,
) {
  if (!documentId) {
    return json({ error: "Document ID is required." }, 400);
  }

  const { data: document, error: documentError } = await db
    .from("portal_documents")
    .select("id,batch_id,sender_id,storage_path,expires_at")
    .eq("id", documentId)
    .gt("expires_at", serverNow.toISOString())
    .maybeSingle();

  if (documentError) {
    logDbError("Download document lookup failed:", documentError);
    throw new Error("Could not verify document availability.");
  }

  if (!document) {
    return json({ error: "Document not found or expired." }, 404);
  }

  const { data: batch, error: batchError } = await db
    .from("portal_batches")
    .select("status")
    .eq("id", document.batch_id)
    .maybeSingle();

  if (batchError) {
    logDbError("Download batch lookup failed:", batchError);
    throw new Error("Could not verify document batch availability.");
  }

  if (!batch || batch.status !== "active") {
    return json({
      error: "This document is no longer available.",
    }, 404);
  }

  let authorized = document.sender_id === accountId;

  if (!authorized) {
    const { data: delivery, error: deliveryError } = await db
      .from("portal_deliveries")
      .select("id")
      .eq("document_id", documentId)
      .eq("recipient_id", accountId)
      .neq("status", "deleted")
      .maybeSingle();

    if (deliveryError) {
      logDbError("Download authorization query failed:", deliveryError);
      throw new Error("Could not verify document access.");
    }

    authorized = !!delivery;
  }

  if (!authorized) {
    return json({
      error: "You are not authorized to access this document.",
    }, 403);
  }

  const { data: signed, error: signedError } = await db.storage
    .from(BUCKET)
    .createSignedUrl(document.storage_path, 60);

  if (signedError || !signed?.signedUrl) {
    if (signedError) {
      logDbError("Secure download link creation failed:", signedError);
    }

    throw new Error("Could not create a secure document link.");
  }

  return json({
    success: true,
    url: signed.signedUrl,
    expires_in_seconds: 60,
  });
}

// Mark a delivery as received only if its document is still available.
async function receiveDocument(
  accountId: string,
  deliveryId: string,
  serverNow: Date,
) {
  if (!deliveryId) {
    return json({ error: "Delivery ID is required." }, 400);
  }

  const { data: delivery, error: deliveryError } = await db
    .from("portal_deliveries")
    .select("id,document_id")
    .eq("id", deliveryId)
    .eq("recipient_id", accountId)
    .eq("status", "pending")
    .maybeSingle();

  if (deliveryError) {
    logDbError("Receive delivery lookup failed:", deliveryError);
    throw new Error("Could not verify the delivery.");
  }

  if (!delivery) {
    return json({
      error: "Delivery not found or already processed.",
    }, 404);
  }

  const { data: document, error: documentError } = await db
    .from("portal_documents")
    .select("id,batch_id,expires_at")
    .eq("id", delivery.document_id)
    .gt("expires_at", serverNow.toISOString())
    .maybeSingle();

  if (documentError) {
    logDbError("Receive document lookup failed:", documentError);
    throw new Error("Could not verify document availability.");
  }

  if (!document) {
    return json({ error: "This document has expired." }, 410);
  }

  const { data: batch, error: batchError } = await db
    .from("portal_batches")
    .select("status")
    .eq("id", document.batch_id)
    .maybeSingle();

  if (batchError) {
    logDbError("Receive batch lookup failed:", batchError);
    throw new Error("Could not verify batch availability.");
  }

  if (!batch || batch.status !== "active") {
    return json({
      error: "This document is no longer available.",
    }, 410);
  }

  const { data, error } = await db
    .from("portal_deliveries")
    .update({
      status: "received",
      received_at: serverNow.toISOString(),
    })
    .eq("id", deliveryId)
    .eq("recipient_id", accountId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    logDbError("Receive delivery update failed:", error);
    throw new Error("Could not update the delivery.");
  }

  if (!data) {
    return json({
      error: "Delivery not found or already processed.",
    }, 404);
  }

  return json({ success: true });
}

// Delete a delivery from the recipient's view.
async function deleteDelivery(
  accountId: string,
  deliveryId: string,
  serverNow: Date,
) {
  if (!deliveryId) {
    return json({ error: "Delivery ID is required." }, 400);
  }

  const { data, error } = await db
    .from("portal_deliveries")
    .update({
      status: "deleted",
      deleted_at: serverNow.toISOString(),
    })
    .eq("id", deliveryId)
    .eq("recipient_id", accountId)
    .neq("status", "deleted")
    .select("id")
    .maybeSingle();

  if (error) {
    logDbError("Delete delivery update failed:", error);
    throw new Error("Could not delete the delivery.");
  }

  if (!data) {
    return json({ error: "Delivery not found." }, 404);
  }

  return json({ success: true });
}

// Recall a complete batch.
async function recallBatch(accountId: string, batchId: string) {
  if (!batchId) {
    return json({ error: "Batch ID is required." }, 400);
  }

  const { data: batch, error } = await db
    .from("portal_batches")
    .select("id,status")
    .eq("id", batchId)
    .eq("sender_id", accountId)
    .maybeSingle();

  if (error) {
    logDbError("Recall batch lookup failed:", error);
    throw new Error("Could not verify the document batch.");
  }

  if (!batch) {
    return json({ error: "Batch not found." }, 404);
  }

  if (batch.status !== "active") {
    return json({
      error: "This batch is already inactive.",
    }, 409);
  }

  const { data: documents, error: documentError } = await db
    .from("portal_documents")
    .select("id,storage_path")
    .eq("batch_id", batchId);

  if (documentError) {
    logDbError("Recall batch document lookup failed:", documentError);
    throw new Error("Could not load batch documents.");
  }

  const paths = (documents || []).map((doc) => doc.storage_path);

  const { error: updateError } = await db
    .from("portal_batches")
    .update({ status: "recalled" })
    .eq("id", batchId)
    .eq("sender_id", accountId)
    .eq("status", "active");

  if (updateError) {
    logDbError("Recall batch update failed:", updateError);
    throw new Error("Could not recall the batch.");
  }

  if (paths.length) {
    const { error: storageError } = await db.storage
      .from(BUCKET)
      .remove(paths);

    if (storageError) {
      logDbError("Recalled batch storage cleanup failed:", storageError);
    }
  }

  const { error: auditError } = await db
    .from("portal_audit_logs")
    .insert({
      actor_id: accountId,
      action: "batch_recalled",
      target_type: "batch",
      target_id: batchId,
      details: {},
    });

  if (auditError) {
    logDbError("Batch recall audit logging failed:", auditError);
  }

  return json({ success: true });
}

// Return a received HTML question paper or PDF prepared examination to its original sender
// after the recipient uploads the completed script as a separate marked PDF document.
async function returnDelivery(
  accountId: string,
  deliveryId: string,
  serverNow: Date,
) {
  if (!deliveryId) {
    return json({ error: "Delivery ID is required." }, 400);
  }

  const { data: delivery, error: deliveryError } = await db
    .from("portal_deliveries")
    .select("id,document_id,status")
    .eq("id", deliveryId)
    .eq("recipient_id", accountId)
    .neq("status", "deleted")
    .maybeSingle();

  if (deliveryError) {
    logDbError("Return delivery lookup failed:", deliveryError);
    throw new Error("Could not verify the original delivery.");
  }

  if (!delivery || delivery.status === "returned") {
    return json({ error: "Delivery not found or already returned." }, 404);
  }

  const { data: document, error: documentError } = await db
    .from("portal_documents")
    .select("id,batch_id,document_type,expires_at")
    .eq("id", delivery.document_id)
    .gt("expires_at", serverNow.toISOString())
    .maybeSingle();

  if (documentError) {
    logDbError("Return document lookup failed:", documentError);
    throw new Error("Could not verify the original document.");
  }

  if (!document || !["question", "prepared"].includes(document.document_type)) {
    return json({ error: "Only active examination question or prepared examination documents can be returned." }, 400);
  }

  const { data: batch, error: batchError } = await db
    .from("portal_batches")
    .select("status")
    .eq("id", document.batch_id)
    .maybeSingle();

  if (batchError) {
    logDbError("Return batch lookup failed:", batchError);
    throw new Error("Could not verify the original batch.");
  }

  if (!batch || batch.status !== "active") {
    return json({ error: "The original batch is no longer active." }, 410);
  }

  const { data, error } = await db
    .from("portal_deliveries")
    .update({ status: "returned", received_at: serverNow.toISOString() })
    .eq("id", deliveryId)
    .eq("recipient_id", accountId)
    .neq("status", "deleted")
    .select("id")
    .maybeSingle();

  if (error) {
    logDbError("Return delivery update failed:", error);
    throw new Error("The completed script was sent, but the original delivery could not be marked returned.");
  }

  if (!data) {
    return json({ error: "The original delivery has already changed." }, 409);
  }

  return json({ success: true });
}

async function createComplaint(accountId: string, message: string) {
  const clean = message.trim();
  if (clean.length < 1 || clean.length > 2000) {
    return json({ error: "A complaint must contain between 1 and 2,000 characters." }, 400);
  }

  const { data, error } = await db
    .from("portal_complaints")
    .insert({ account_id: accountId, message: clean })
    .select("id,message,status,created_at,updated_at")
    .single();

  if (error || !data) {
    if (error) logDbError("Complaint creation failed:", error);
    throw new Error("Could not submit the complaint.");
  }

  return json({ success: true, complaint: data });
}

async function listComplaints(accountId: string, isAdmin: boolean) {
  let query = db
    .from("portal_complaints")
    .select("id,account_id,message,status,created_at,updated_at")
    .order("created_at", { ascending: false })
    .limit(isAdmin ? 200 : 50);

  if (!isAdmin) query = query.eq("account_id", accountId);

  const { data: complaints, error } = await query;
  if (error) {
    logDbError("Complaint list query failed:", error);
    throw new Error("Could not load complaints.");
  }

  if (!isAdmin || !complaints?.length) {
    return json({ success: true, complaints: complaints || [] });
  }

  const accountIds = [...new Set(complaints.map((item) => item.account_id))];
  const { data: accounts, error: accountError } = await db
    .from("portal_accounts")
    .select("id,account_name,reference_id")
    .in("id", accountIds);

  if (accountError) {
    logDbError("Complaint account lookup failed:", accountError);
    throw new Error("Could not load complaint account details.");
  }

  const accountMap = new Map((accounts || []).map((item) => [item.id, item]));
  return json({
    success: true,
    complaints: complaints.map((item) => ({
      ...item,
      account: accountMap.get(item.account_id) || null,
    })),
  });
}

async function adminOverview() {
  const [
    accountsResult,
    batchesResult,
    complaintsResult,
    accountsCountResult,
    activeAccountsCountResult,
    batchesCountResult,
    activeBatchesCountResult,
    openComplaintsCountResult,
  ] = await Promise.all([
    db.from("portal_accounts")
      .select("id,account_name,reference_id,is_admin,is_suspended,created_at,last_seen_at,last_login_at,last_logout_at")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    db.from("portal_batches")
      .select("id,sender_id,document_type,recipient_count,total_size_bytes,status,created_at,expires_at")
      .order("created_at", { ascending: false })
      .limit(100),
    db.from("portal_complaints")
      .select("id,account_id,message,status,created_at,updated_at")
      .order("created_at", { ascending: false })
      .limit(100),
    db.from("portal_accounts").select("id", { count: "exact", head: true }).is("deleted_at", null),
    db.from("portal_accounts").select("id", { count: "exact", head: true }).is("deleted_at", null).eq("is_suspended", false),
    db.from("portal_batches").select("id", { count: "exact", head: true }),
    db.from("portal_batches").select("id", { count: "exact", head: true }).eq("status", "active"),
    db.from("portal_complaints").select("id", { count: "exact", head: true }).in("status", ["open", "reviewing"]),
  ]);

  const queryErrors = [
    accountsResult.error,
    batchesResult.error,
    complaintsResult.error,
    accountsCountResult.error,
    activeAccountsCountResult.error,
    batchesCountResult.error,
    activeBatchesCountResult.error,
    openComplaintsCountResult.error,
  ].filter(Boolean);

  if (queryErrors.length) {
    logDbError("Owner dashboard query failed:", queryErrors[0]);
    throw new Error("Could not load owner dashboard data.");
  }

  const { data: counts, error: countsError } = await db.rpc("portal_account_document_counts");
  if (countsError) {
    logDbError("Account document counts failed:", countsError);
    throw new Error("Could not load account document counts.");
  }
  const countMap = new Map<string, { account_id: string; sent: number; received: number }>((counts || []).map((row: { account_id: string; sent: number; received: number }) => [row.account_id, row]));
  const accounts = accountsResult.data || [];
  const batches = batchesResult.data || [];
  const complaints = complaintsResult.data || [];
  const complaintAccountIds = [...new Set(complaints.map((item) => item.account_id))];
  const { data: complaintAccounts, error: complaintAccountsError } = complaintAccountIds.length
    ? await db.from("portal_accounts")
      .select("id,account_name,reference_id")
      .in("id", complaintAccountIds)
    : { data: [], error: null };

  if (complaintAccountsError) {
    logDbError("Owner complaint account lookup failed:", complaintAccountsError);
    throw new Error("Could not load complaint account details.");
  }

  const accountMap = new Map((complaintAccounts || []).map((item) => [item.id, item]));

  return json({
    success: true,
    summary: {
      accounts: accountsCountResult.count || 0,
      active_accounts: activeAccountsCountResult.count || 0,
      batches: batchesCountResult.count || 0,
      active_batches: activeBatchesCountResult.count || 0,
      open_complaints: openComplaintsCountResult.count || 0,
    },
    accounts: accounts.map((a) => ({ ...a, sent_count: countMap.get(a.id)?.sent || 0, received_count: countMap.get(a.id)?.received || 0 })),
    batches,
    complaints: complaints.map((item) => ({
      ...item,
      account: accountMap.get(item.account_id) || null,
    })),
  });
}

async function updateComplaintStatus(complaintId: string, status: string, serverNow: Date) {
  const allowed = ["open", "reviewing", "resolved", "closed"];
  if (!complaintId || !allowed.includes(status)) {
    return json({ error: "A valid complaint and status are required." }, 400);
  }

  const { data, error } = await db
    .from("portal_complaints")
    .update({ status, updated_at: serverNow.toISOString() })
    .eq("id", complaintId)
    .select("id,status,updated_at")
    .maybeSingle();

  if (error) {
    logDbError("Complaint status update failed:", error);
    throw new Error("Could not update complaint status.");
  }
  if (!data) return json({ error: "Complaint not found." }, 404);
  return json({ success: true, complaint: data });
}

// Main API entry point.
// ----------------------------------------
// JOAT REPORTPRO ONLINE EXAMINATIONS
// ----------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validExamPayload(value: unknown) {
  if (!isPlainObject(value) || value.format !== "JOAT-EXAM-1") return false;
  if (typeof value.exam_id !== "string" || !value.exam_id.trim() || value.exam_id.length > 120) return false;
  if (typeof value.student_id !== "string" || !value.student_id.trim() || value.student_id.length > 60) return false;
  if (typeof value.student_name !== "string" || !value.student_name.trim() || value.student_name.length > 160) return false;
  if (typeof value.title !== "string" || !value.title.trim() || value.title.length > 200) return false;
  if (typeof value.subject !== "string" || value.subject.length > 160) return false;
  if (!Number.isInteger(Number(value.duration_minutes)) || Number(value.duration_minutes) < 1 || Number(value.duration_minutes) > 600) return false;
  if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > 250) return false;
  return value.questions.every((q, index) => isPlainObject(q)
    && Number(q.number) === index + 1
    && typeof q.type === "string" && q.type.length <= 80
    && typeof q.prompt === "string" && q.prompt.length <= 12000
    && Number.isFinite(Number(q.marks)) && Number(q.marks) >= 0 && Number(q.marks) <= 100
    && (q.options === undefined || (Array.isArray(q.options) && q.options.length <= 12
      && q.options.every((o) => typeof o === "string" && o.length <= 2000)))
  );
}

async function publishOnlineExams(accountId: string, rawPapers: unknown) {
  if (!Array.isArray(rawPapers) || rawPapers.length < 1 || rawPapers.length > 100) {
    return json({ error: "Select between 1 and 100 generated HTML examination papers." }, 400);
  }
  const papers = rawPapers as unknown[];
  const refs = papers.map((paper) => isPlainObject(paper) && isPlainObject(paper.exam)
    ? String(paper.exam.student_id || "").trim() : "");
  if (refs.some((ref) => !ref) || new Set(refs).size !== refs.length) {
    return json({ error: "Each HTML paper must contain a unique student ID." }, 400);
  }

  const { data: accounts, error: accountError } = await db.from("portal_accounts")
    .select("id,reference_id,account_name,deleted_at,is_suspended")
    .in("reference_id", refs);
  if (accountError) {
    logDbError("Online examination recipient lookup failed:", accountError);
    throw new Error("Could not verify the student accounts.");
  }
  const byReference = new Map((accounts || []).map((a: any) => [String(a.reference_id), a]));
  const missing = refs.filter((ref) => !byReference.has(ref));
  if (missing.length) return json({ error: `No active portal account was found for: ${missing.join(", ")}` }, 400);

  const rows: Record<string, unknown>[] = [];
  for (const paper of papers) {
    if (!isPlainObject(paper) || !validExamPayload(paper.exam)) {
      return json({ error: "One or more HTML papers contain an unsupported or invalid JOAT examination format." }, 400);
    }
    const exam = paper.exam as Record<string, any>;
    const student: any = byReference.get(String(exam.student_id).trim());
    if (!student || student.deleted_at || student.is_suspended) {
      return json({ error: `Student account ${exam.student_id} is not active.` }, 400);
    }
    // Store only the public question data. Ignore any extra properties in the source HTML.
    const publicPayload = {
      format: "JOAT-EXAM-1",
      exam_id: exam.exam_id.trim(),
      student_id: exam.student_id.trim(),
      original_filename: String(paper.original_filename || `JOAT_Exam_${exam.exam_id}.html`).slice(0, 240),
      student_name: exam.student_name.trim(),
      title: exam.title.trim(),
      subject: exam.subject.trim(),
      instructions: typeof exam.instructions === "string" ? exam.instructions.slice(0, 4000) : "",
      duration_minutes: Number(exam.duration_minutes),
      questions: exam.questions.map((q: any, index: number) => ({
        number: index + 1,
        type: q.type,
        prompt: q.prompt,
        options: Array.isArray(q.options) ? q.options : [],
        marks: Number(q.marks),
      })),
    };
    rows.push({
      created_by: accountId,
      student_account_id: student.id,
      exam_id: publicPayload.exam_id,
      student_reference: publicPayload.student_id,
      student_name: publicPayload.student_name,
      title: publicPayload.title,
      subject: publicPayload.subject,
      duration_minutes: publicPayload.duration_minutes,
      exam_payload: publicPayload,
      original_filename: publicPayload.original_filename,
    });
  }

  const { data, error } = await db.from("portal_online_exams").insert(rows)
    .select("id,exam_id,student_reference,student_name,title,subject,status,created_at");
  if (error) {
    if (error.code === "23505") return json({ error: "At least one student already has this examination assigned. Remove the existing assignment before publishing again." }, 409);
    logDbError("Online examination publish failed:", error);
    throw new Error("The examination papers could not be published.");
  }
  return json({ success: true, published: data?.length || 0, assignments: data || [] });
}

async function listStudentOnlineExams(accountId: string) {
  const { data, error } = await db.from("portal_online_exams")
    .select("id,exam_id,student_reference,student_name,title,subject,duration_minutes,status,created_at,submitted_at")
    .eq("student_account_id", accountId).order("created_at", { ascending: false });
  if (error) throw new Error("Could not load your examinations.");
  return json({ exams: data || [] });
}

async function getStudentOnlineExam(accountId: string, assignmentId: string) {
  const { data, error } = await db.from("portal_online_exams")
    .select("id,exam_payload,status,submitted_at")
    .eq("id", assignmentId).eq("student_account_id", accountId).maybeSingle();
  if (error) throw new Error("Could not load the examination.");
  if (!data) return json({ error: "This examination is not assigned to your account." }, 404);
  return json({ exam: data });
}

async function submitStudentOnlineExam(accountId: string, assignmentId: string, raw: unknown, pdfBase64: unknown, serverNow: Date) {
  if (!isPlainObject(raw) || raw.format !== "JOAT-EXAM-1" || typeof raw.exam_id !== "string"
      || typeof raw.student_id !== "string" || !isPlainObject(raw.answers)) {
    return json({ error: "Invalid JOAT examination answer data." }, 400);
  }
  if (typeof pdfBase64 !== "string" || pdfBase64.length < 100 || pdfBase64.length > 13_000_000) {
    return json({ error: "A valid PDF examination submission is required (maximum 9 MB)." }, 400);
  }
  const { data: assignment, error: lookupError } = await db.from("portal_online_exams")
    .select("id,exam_id,student_reference,student_name,original_filename,exam_payload,status,created_by")
    .eq("id", assignmentId).eq("student_account_id", accountId).maybeSingle();
  if (lookupError) throw new Error("Could not verify the examination assignment.");
  if (!assignment) return json({ error: "This examination is not assigned to your account." }, 404);
  if (assignment.status === "submitted") return json({ error: "This examination has already been submitted." }, 409);
  if (raw.exam_id !== assignment.exam_id || raw.student_id !== assignment.student_reference) {
    return json({ error: "The answer file does not match this student and examination." }, 400);
  }
  const validNumbers = new Set((assignment.exam_payload.questions || []).map((q: any) => String(q.number)));
  const answerEntries = Object.entries(raw.answers);
  if (answerEntries.length > validNumbers.size || answerEntries.some(([key, value]) => !validNumbers.has(key)
      || typeof value !== "string" || value.length > 12000)) {
    return json({ error: "The submitted answers contain an invalid question number or answer." }, 400);
  }
  const answerPayload = {
    format: "JOAT-EXAM-1",
    exam_id: assignment.exam_id,
    student_id: assignment.student_reference,
    answers: raw.answers,
  };
  const submittedAt = serverNow.toISOString();
  let pdfBytes: Uint8Array;
  try {
    const binary = atob(pdfBase64);
    pdfBytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch { return json({ error: "The generated PDF is not valid base64 data." }, 400); }
  if (pdfBytes.length < 100 || pdfBytes.length > 9 * 1024 * 1024
      || new TextDecoder().decode(pdfBytes.slice(0, 5)) !== "%PDF-") {
    return json({ error: "The generated file is not a valid PDF or exceeds 9 MB." }, 400);
  }
  const baseName = String(assignment.original_filename || `JOAT_Exam_${assignment.exam_id}.html`)
    .replace(/\.(html?|htm)$/i, "")
    .replace(/[^a-z0-9._-]+/gi, "_").slice(0, 160) || `JOAT_Exam_${assignment.exam_id}`;
  const pdfFilename = `${baseName}_${String(assignment.student_reference).replace(/[^a-z0-9_-]+/gi, "_")}.pdf`;
  const storagePath = `exam-submissions/${assignment.created_by}/${assignment.id}/${pdfFilename}`;
  const { error: storageError } = await db.storage.from(BUCKET).upload(storagePath, pdfBytes, {
    contentType: "application/pdf", upsert: false, cacheControl: "3600",
  });
  if (storageError) {
    logDbError("Online examination PDF upload failed:", storageError);
    throw new Error("Your PDF could not be securely submitted. Please try again.");
  }
  const { error: insertError } = await db.from("portal_online_exam_submissions").insert({
    exam_assignment_id: assignment.id,
    exam_id: assignment.exam_id,
    student_reference: assignment.student_reference,
    answer_payload: answerPayload,
    pdf_storage_path: storagePath,
    pdf_filename: pdfFilename,
    submitted_at: submittedAt,
  });
  if (insertError) {
    await db.storage.from(BUCKET).remove([storagePath]);
    if (insertError.code === "23505") return json({ error: "This examination has already been submitted." }, 409);
    logDbError("Online examination submission failed:", insertError);
    throw new Error("Your answers could not be submitted. Please try again.");
  }
  const { error: updateError } = await db.from("portal_online_exams")
    .update({ status: "submitted", submitted_at: submittedAt }).eq("id", assignment.id).eq("status", "assigned");
  if (updateError) throw new Error("Answers were received, but the examination status could not be updated. Contact your teacher.");
  return json({ success: true, submitted_at: submittedAt });
}

async function downloadTeacherOnlineExamPdf(accountId: string, assignmentId: string) {
  if (!assignmentId) return json({ error: "Examination assignment ID is required." }, 400);
  const { data: assignment, error } = await db.from("portal_online_exams")
    .select("id,created_by")
    .eq("id", assignmentId).eq("created_by", accountId).maybeSingle();
  if (error) throw new Error("Could not verify the examination owner.");
  if (!assignment) return json({ error: "This examination is not assigned by your account." }, 404);
  const { data: submission, error: submissionError } = await db.from("portal_online_exam_submissions")
    .select("pdf_storage_path,pdf_filename")
    .eq("exam_assignment_id", assignmentId).maybeSingle();
  if (submissionError) throw new Error("Could not find the submitted PDF.");
  if (!submission?.pdf_storage_path) return json({ error: "The student has not submitted a PDF." }, 404);
  const { data: signed, error: signedError } = await db.storage.from(BUCKET)
    .createSignedUrl(submission.pdf_storage_path, 120, { download: submission.pdf_filename || true });
  if (signedError || !signed?.signedUrl) throw new Error("Could not create a secure PDF download link.");
  return json({ url: signed.signedUrl, filename: submission.pdf_filename });
}

async function listTeacherOnlineExamResults(accountId: string) {
  const { data: assignments, error } = await db.from("portal_online_exams")
    .select("id,exam_id,student_reference,student_name,title,subject,status,created_at,submitted_at")
    .eq("created_by", accountId).order("created_at", { ascending: false });
  if (error) throw new Error("Could not load published examinations.");
  const ids = (assignments || []).map((row: any) => row.id);
  let submissions: any[] = [];
  if (ids.length) {
    const result = await db.from("portal_online_exam_submissions")
      .select("exam_assignment_id,answer_payload,submitted_at,pdf_storage_path,pdf_filename").in("exam_assignment_id", ids);
    if (result.error) throw new Error("Could not load submitted answers.");
    submissions = result.data || [];
  }
  const byAssignment = new Map(submissions.map((s: any) => [s.exam_assignment_id, s]));
  return json({ assignments: (assignments || []).map((a: any) => ({
    ...a,
    submission: byAssignment.get(a.id) || null,
  })) });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "POST required." }, 405);
  }

  try {
    const contentLength = Number(
      req.headers.get("content-length") || 0,
    );

    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_BATCH + 1024 * 1024
    ) {
      return json({ error: "Request is too large." }, 413);
    }

    const auth = await getSession(req);

    if (!auth) {
      return json({
        error: "Your session has expired. Please log in again.",
      }, 401);
    }

    const accountId = auth.account.id;
    const serverNow = auth.serverNow;

    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const action = String(form.get("action") || "");

      if (action !== "upload") {
        return json({ error: "Unknown upload action." }, 400);
      }

      return await uploadBatch(accountId, form, serverNow);
    }

    let body: Record<string, unknown>;

    try {
      const parsed = await req.json();

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      ) {
        return json({ error: "Invalid request body." }, 400);
      }

      body = parsed as Record<string, unknown>;
    } catch {
      return json({ error: "Invalid JSON request body." }, 400);
    }

    const action = String(body.action || "");

    switch (action) {
      case "online-exam-publish":
        if (!auth.account.is_admin && auth.account.can_publish_exams !== true) {
          return json({ error: "Teacher examination-publishing permission is required." }, 403);
        }
        return await publishOnlineExams(accountId, body.papers);

      case "online-exam-list":
        return await listStudentOnlineExams(accountId);

      case "online-exam-get":
        return await getStudentOnlineExam(accountId, String(body.assignment_id || ""));

      case "online-exam-submit":
        return await submitStudentOnlineExam(accountId, String(body.assignment_id || ""), body.answer_payload, body.pdf_base64, serverNow);

      case "online-exam-download":
        if (!auth.account.is_admin && auth.account.can_publish_exams !== true) {
          return json({ error: "Teacher examination-publishing permission is required." }, 403);
        }
        return await downloadTeacherOnlineExamPdf(accountId, String(body.assignment_id || ""));

      case "online-exam-results":
        if (!auth.account.is_admin && auth.account.can_publish_exams !== true) {
          return json({ error: "Teacher examination-publishing permission is required." }, 403);
        }
        return await listTeacherOnlineExamResults(accountId);

      case "list":
        return await listDocuments(
          accountId,
          String(body.direction || ""),
          serverNow,
        );

      case "download":
        return await downloadDocument(
          accountId,
          String(body.document_id || ""),
          serverNow,
        );

      case "receive":
        return await receiveDocument(
          accountId,
          String(body.delivery_id || ""),
          serverNow,
        );

      case "delete":
        return await deleteDelivery(
          accountId,
          String(body.delivery_id || ""),
          serverNow,
        );

      case "recall":
        return await recallBatch(
          accountId,
          String(body.batch_id || ""),
        );

      case "return":
        return await returnDelivery(
          accountId,
          String(body.delivery_id || ""),
          serverNow,
        );

      case "complaint-create":
        return await createComplaint(
          accountId,
          String(body.message || ""),
        );

      case "complaint-list":
        return await listComplaints(accountId, auth.account.is_admin === true);

      case "admin-overview":
        if (!auth.account.is_admin) {
          return json({ error: "Owner access is required." }, 403);
        }
        return await adminOverview();

      case "admin-user-action": {
        if (!auth.account.is_admin) return json({ error: "Owner access is required." }, 403);
        const target = String(body.account_id || "");
        const operation = String(body.operation || "");
        if (!target || target === accountId || !["suspend", "restore", "delete"].includes(operation))
          return json({ error: "Invalid account action." }, 400);
        const { data: targetAccount, error: lookupError } = await db.from("portal_accounts")
          .select("id,is_admin,deleted_at").eq("id", target).maybeSingle();
        if (lookupError) throw new Error("Could not verify account.");
        if (!targetAccount || targetAccount.deleted_at || targetAccount.is_admin)
          return json({ error: "Only ordinary user accounts can be managed." }, 403);
        const patch = operation === "delete"
          ? { is_suspended: true, deleted_at: serverNow.toISOString() }
          : { is_suspended: operation === "suspend" };
        const { error: updateError } = await db.from("portal_accounts").update(patch)
          .eq("id", target).eq("is_admin", false).is("deleted_at", null);
        if (updateError) throw new Error("Could not update account.");
        if (operation !== "restore") {
          const { error } = await db.from("portal_sessions").delete().eq("account_id", target);
          if (error) throw new Error("Account disabled, but session cleanup failed.");
        }
        return json({ success: true });
      }
    case "admin-complaint-update":
        if (!auth.account.is_admin) {
          return json({ error: "Owner access is required." }, 403);
        }
        return await updateComplaintStatus(
          String(body.complaint_id || ""),
          String(body.status || ""),
          serverNow,
        );

      default:
        return json({ error: "Unknown action." }, 400);
    }
  } catch (error) {
    console.error("JOAT document API error:", error);

    return json({
      error: error instanceof Error
        ? error.message
        : "An unexpected server error occurred.",
    }, 500);
  }
});
