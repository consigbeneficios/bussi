// Comprovante público verificável: o token longo autoriza somente consultar UMA fatura paga.
const url=Deno.env.get("SUPABASE_URL");
if (url !== "https://lwygwsuvlmvjflfyxwwr.supabase.co") throw Error("Projeto de comprovante Vem Benefícios inválido.");
const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const allowed=new Set(["https://vemcardpay.com.br"]);
function reply(status:number,data:unknown,origin:string|null){
 const headers=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"});
 if(origin && allowed.has(origin)){headers.set("access-control-allow-origin",origin);headers.set("vary","Origin");headers.set("access-control-allow-headers","content-type, apikey, authorization");headers.set("access-control-allow-methods","POST, OPTIONS");}
 return new Response(status===204?null:JSON.stringify(data),{status,headers});
}
Deno.serve(async(request:Request)=>{
 const origin=request.headers.get("origin");
 if(origin&&!allowed.has(origin))return reply(403,{erro:"Origem não autorizada."},null);
 if(request.method==="OPTIONS")return reply(204,null,origin);
 if(request.method!=="POST")return reply(405,{erro:"Método inválido."},origin);
 if(Number(request.headers.get("content-length")||0)>1024)return reply(413,{erro:"Solicitação excessiva."},origin);
 try{
   const data=await request.json();
   const numero=Number(data?.numero),token=data?.token;
   if(!Number.isSafeInteger(numero)||numero<1||typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token))
     return reply(404,{erro:"Comprovante não encontrado."},origin);
   if(!key)throw Error("Secret missing");
   const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
   const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
   const result=await fetch(url+"/rest/v1/rpc/bussi_comprovante_verificado",{
     method:"POST",
     headers:{"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"},
     body:JSON.stringify({p_numero:numero,p_hash:hash}),
     cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)
   });
   if(!result.ok)throw Error("Consulta financeira indisponível");
   const paid=await result.json();
   if(!paid||paid.verification!=="nitro_ledger"||paid.status!=="LIQUIDADO")
     return reply(404,{erro:"Não existe pagamento confirmado para este comprovante."},origin);
   return reply(200,paid,origin);
 }catch{
   return reply(503,{erro:"Não foi possível verificar o pagamento. Tente novamente."},origin);
 }
});