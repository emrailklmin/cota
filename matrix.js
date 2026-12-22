// Small vector and matrix helpers for the scale fit under Verify. Matrices are arrays of rows.
export const sub3=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const len3=a=>Math.hypot(a[0],a[1],a[2]);
export const crs3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const xrow=u=>[u[0]*u[0],u[1]*u[1],u[2]*u[2],2*u[0]*u[1],2*u[0]*u[2],2*u[1]*u[2]];
export const zeros=n=>Array.from({length:n},()=>new Array(n).fill(0));
export const mv=(A,x)=>A.map(r=>r.reduce((s,v,i)=>s+v*x[i],0));
export const dotv=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export const quad=(A,x)=>dotv(x,mv(A,x));
export const mm=(A,B)=>A.map(r=>B[0].map((_,j)=>r.reduce((s,v,k)=>s+v*B[k][j],0)));
export function inv(A){const n=A.length,M=A.map((r,i)=>[...r,...Array.from({length:n},(_,j)=>+(i===j))]);
  for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(M[r][c])>Math.abs(M[p][c]))p=r;[M[c],M[p]]=[M[p],M[c]];
    const d=M[c][c]||1e-300;for(let j=0;j<2*n;j++)M[c][j]/=d;
    for(let r=0;r<n;r++)if(r!==c){const f=M[r][c];if(f)for(let j=0;j<2*n;j++)M[r][j]-=f*M[c][j]}}
  return M.map(r=>r.slice(n))}
export function chol(A){const n=A.length,L=zeros(n);for(let i=0;i<n;i++)for(let j=0;j<=i;j++){let s=A[i][j];for(let k=0;k<j;k++)s-=L[i][k]*L[j][k];L[i][j]=i===j?Math.sqrt(Math.max(s,1e-18)):s/L[j][j]}return L}
export function eig3(A){
  const V=[[1,0,0],[0,1,0],[0,0,1]];A=A.map(r=>r.slice());
  for(let sw=0;sw<40;sw++){
    if(A[0][1]**2+A[0][2]**2+A[1][2]**2<1e-24*(Math.abs(A[0][0])+Math.abs(A[1][1])+Math.abs(A[2][2])+1e-300)**2)break;
    for(const [p,q] of [[0,1],[0,2],[1,2]]){
      if(Math.abs(A[p][q])<1e-300)continue;
      const th=(A[q][q]-A[p][p])/(2*A[p][q]),t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)),c=1/Math.sqrt(t*t+1),s=t*c;
      for(let k=0;k<3;k++){const a=A[k][p],b=A[k][q];A[k][p]=c*a-s*b;A[k][q]=s*a+c*b}
      for(let k=0;k<3;k++){const a=A[p][k],b=A[q][k];A[p][k]=c*a-s*b;A[q][k]=s*a+c*b}
      for(let k=0;k<3;k++){const a=V[k][p],b=V[k][q];V[k][p]=c*a-s*b;V[k][q]=s*a+c*b}
    }
  }
  return [0,1,2].map(i=>({val:A[i][i],vec:[V[0][i],V[1][i],V[2][i]]})).sort((x,y)=>y.val-x.val);
}
export const Gmat=th=>[[th[0],th[3],th[4]],[th[3],th[1],th[5]],[th[4],th[5],th[2]]];
