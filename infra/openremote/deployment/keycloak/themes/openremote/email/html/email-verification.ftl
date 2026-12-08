<#-- El correo para confirmar el email de una cuenta (al registrarse, o al
     ingresar con una cuenta que todavía no lo confirmó). Mismo aspecto que el
     de «Olvidé mi contraseña» y el de las invitaciones del portal. Sin
     imágenes, y con un solo link: el de Keycloak para confirmar. El link no se
     muestra escrito porque es muy largo; quien no ve el botón lo tiene en la
     versión de texto del mismo correo. -->
<#assign lasts = linkExpirationFormatter(linkExpiration)>
<!doctype html>
<html lang="${(locale.language)!'es'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${msg("emailVerificationSubject")}</title>
</head>
<body style="margin:0;padding:0;background:#f2f6f4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${msg("ppcVerifyPreview", lasts)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f6f4;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dde4e7;border-radius:14px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0c1b26;">
<tr><td style="background:#0e5c43;padding:22px 26px;color:#ffffff;">
<div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;opacity:0.85;">${msg("ppcVerifyEyebrow", realmName)}</div>
<div style="font-size:24px;font-weight:700;line-height:1.25;margin-top:6px;">${msg("ppcVerifyTitle")}</div>
</td></tr>
<tr><td style="padding:22px 26px 6px;font-size:15px;line-height:1.6;">
<p style="margin:0 0 20px;">${msg("ppcVerifyLead")}</p>
<p style="margin:0 0 20px;"><a href="${link}" style="display:inline-block;background:#0c1b26;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:9px;">${msg("ppcVerifyButton")}</a></p>
<p style="margin:0 0 14px;color:#44545e;">${msg("ppcVerifyExpiry", lasts)}</p>
</td></tr>
<tr><td style="padding:14px 26px 22px;border-top:1px solid #dde4e7;font-size:13px;line-height:1.6;color:#44545e;">
<p style="margin:0;">${msg("ppcVerifyIgnore")}</p>
</td></tr>
</table>
<div style="max-width:520px;padding:14px 4px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#44545e;text-align:left;">PPC · Power Plant Control</div>
</td></tr>
</table>
</body>
</html>
