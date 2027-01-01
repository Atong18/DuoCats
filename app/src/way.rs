// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    time::Duration,
};

use tokio::{net::UdpSocket, time::timeout};

const MIRRORS: [&str; 4] = ["stun.chat.bilibili.com", "stun.miwifi.com", "stun.hitv.com", "stun.cloudflare.com"];
const NAMES: [Ipv4Addr; 3] = [Ipv4Addr::new(1, 1, 1, 1), Ipv4Addr::new(223, 5, 5, 5), Ipv4Addr::new(119, 29, 29, 29)];
const COOKIE: [u8; 4] = [0x21, 0x12, 0xA4, 0x42];

#[used]
pub static WAY_ROUTE_SALT: [u8; 16] = [
    0x7D, 0x8E, 0x26, 0x6C, 0xA4, 0x03, 0xE0, 0x32,
    0xC2, 0x04, 0xC8, 0x53, 0x25, 0xA4, 0x81, 0x0D,
];

pub struct Way {
    pub card: Ipv4Addr,
    pub six: Option<Ipv6Addr>,
    pub port: u16,
    pub seen: Vec<SocketAddr>,
    pub side: Vec<(Ipv4Addr, u8)>,
}

pub async fn find() -> Option<Way> {
    let (card, side) = cards()?;
    let sock = UdpSocket::bind((card, 0)).await.ok()?;
    let port = sock.local_addr().ok()?.port();
    let seen = timeout(Duration::from_millis(2600), ask(&sock, card)).await.unwrap_or_default();
    (!seen.is_empty()).then_some(Way { card, six: six(card), port, seen, side })
}

async fn ask(sock: &UdpSocket, card: Ipv4Addr) -> Vec<SocketAddr> {
    let mut places = tokio::task::JoinSet::new();
    for name in MIRRORS {
        places.spawn(async move { timeout(Duration::from_millis(900), look_up(name, card)).await.ok().flatten() });
    }
    let places: Vec<Ipv4Addr> = places.join_all().await.into_iter().flatten().collect();
    let targets: Vec<SocketAddr> = places.iter().map(|p| SocketAddr::new(IpAddr::V4(*p), 3478)).collect();
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().subsec_nanos();
    let id: [u8; 12] = std::array::from_fn(|i| {
        let mix = nanos.rotate_left((i * 3) as u32) ^ (port_of(sock) as u32).wrapping_mul(2654435761);
        (mix >> ((i % 4) * 8)) as u8 ^ (i as u8).wrapping_mul(37)
    });
    let mut question = vec![0, 1, 0, 0];
    question.extend_from_slice(&COOKIE);
    question.extend_from_slice(&id);
    let (mut seen, mut answered) = (vec![], 0);
    for _ in 0..3 {
        for target in &targets {
            let _ = sock.send_to(&question, *target).await;
        }
        let mut buf = [0u8; 512];
        while let Ok(Ok((n, from))) = timeout(Duration::from_millis(350), sock.recv_from(&mut buf)).await {
            if !targets.contains(&from) {
                continue;
            }
            if let Some(a) = mirrored(&buf[..n], &id) {
                answered += 1;
                if !seen.contains(&a) {
                    seen.push(a);
                }
            }
        }
        if answered >= places.len().min(3) {
            break;
        }
    }
    seen
}
fn port_of(sock: &UdpSocket) -> u16 {
    sock.local_addr().map(|a| a.port()).unwrap_or(0)
}

fn mirrored(d: &[u8], id: &[u8; 12]) -> Option<SocketAddr> {
    if d.len() < 20 || d[..2] != [1, 1] || d[8..20] != id[..] {
        return None;
    }
    let mut at = 20;
    while at + 4 <= d.len() {
        let (kind, len) = (u16::from_be_bytes([d[at], d[at + 1]]), u16::from_be_bytes([d[at + 2], d[at + 3]]) as usize);
        let v = d.get(at + 4..at + 4 + len)?;
        if kind == 0x20 && len >= 8 && v[1] == 1 {
            let port = u16::from_be_bytes([v[2] ^ COOKIE[0], v[3] ^ COOKIE[1]]);
            let ip = Ipv4Addr::new(v[4] ^ COOKIE[0], v[5] ^ COOKIE[1], v[6] ^ COOKIE[2], v[7] ^ COOKIE[3]);
            return Some(SocketAddr::new(IpAddr::V4(ip), port));
        }
        at += 4 + len.next_multiple_of(4);
    }
    None
}

async fn look_up(name: &str, card: Ipv4Addr) -> Option<Ipv4Addr> {
    let sock = UdpSocket::bind((card, 0)).await.ok()?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().subsec_nanos();
    let id = ((nanos as u16) ^ port_of(&sock).rotate_left(5)).to_be_bytes();
    let mut q = vec![id[0], id[1], 1, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for part in name.split('.') {
        q.push(part.len() as u8);
        q.extend_from_slice(part.as_bytes());
    }
    q.extend_from_slice(&[0, 0, 1, 0, 1]);
    let targets: [SocketAddr; 3] = NAMES.map(|ip| SocketAddr::new(IpAddr::V4(ip), 53));
    for target in targets {
        let _ = sock.send_to(&q, target).await;
    }
    let mut buf = [0u8; 1024];
    while let Ok((n, from)) = sock.recv_from(&mut buf).await {
        if !targets.contains(&from) {
            continue;
        }
        if let Some(ip) = first_address(&buf[..n], &id, q.len()) {
            return Some(ip);
        }
    }
    None
}
fn first_address(d: &[u8], id: &[u8; 2], asked: usize) -> Option<Ipv4Addr> {
    if d.len() < asked || d[..2] != id[..] {
        return None;
    }
    let mut at = asked;
    for _ in 0..u16::from_be_bytes([d[6], d[7]]) {
        loop {
            let b = *d.get(at)?;
            if b == 0 {
                at += 1;
                break;
            }
            if b >= 0xC0 {
                d.get(at + 1)?;
                at += 2;
                break;
            }
            if b > 63 {
                return None;
            }
            at = at.checked_add(b as usize + 1)?;
        }
        let head = d.get(at..at + 10)?;
        let (kind, len) = (u16::from_be_bytes([head[0], head[1]]), u16::from_be_bytes([head[8], head[9]]) as usize);
        let v = d.get(at + 10..at + 10 + len)?;
        if kind == 1 && len == 4 {
            let ip = Ipv4Addr::new(v[0], v[1], v[2], v[3]);
            return (!made_up(ip)).then_some(ip);
        }
        at = at.checked_add(10 + len)?;
    }
    None
}
fn made_up(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 198 && b & 0xFE == 18 || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified()
}

#[cfg(windows)]
fn table(family: u32) -> Option<Vec<u64>> {
    use windows::Win32::NetworkManagement::IpHelper::{GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST};
    let mut size = 32 * 1024u32;
    let mut room: Vec<u64> = vec![0; size as usize / 8];
    let flags = GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    let mut code = 111;
    for _ in 0..3 {
        code = unsafe { GetAdaptersAddresses(family, flags, None, Some(room.as_mut_ptr() as *mut _), &mut size) };
        if code != 111 {
            break;
        }
        room = vec![0; size as usize / 8 + 1];
    }
    (code == 0).then_some(room)
}

#[cfg(windows)]
pub fn six(card: Ipv4Addr) -> Option<Ipv6Addr> {
    use windows::Win32::{
        NetworkManagement::IpHelper::IP_ADAPTER_ADDRESSES_LH,
        Networking::WinSock::{IpDadStatePreferred, AF_INET, AF_INET6, SOCKADDR_IN, SOCKADDR_IN6},
    };
    let room = table(0)?;
    let mut next = room.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
    while let Some(a) = unsafe { next.as_ref() } {
        next = a.Next;
        let (mut mine, mut has) = (false, vec![]);
        let mut one = a.FirstUnicastAddress;
        while let Some(u) = unsafe { one.as_ref() } {
            one = u.Next;
            let Some(s) = (unsafe { u.Address.lpSockaddr.as_ref() }) else { continue };
            let slen = u.Address.iSockaddrLength as usize;
            if s.sa_family == AF_INET && slen >= size_of::<SOCKADDR_IN>() {
                mine |= unsafe { (*(u.Address.lpSockaddr as *const SOCKADDR_IN)).sin_addr.S_un.S_addr }.to_ne_bytes() == card.octets();
            } else if s.sa_family == AF_INET6 && slen >= size_of::<SOCKADDR_IN6>() && u.DadState == IpDadStatePreferred {
                let ip = Ipv6Addr::from(unsafe { (*(u.Address.lpSockaddr as *const SOCKADDR_IN6)).sin6_addr.u.Byte });
                if ip.segments()[0] & 0xE000 == 0x2000 {
                    has.push((u.PreferredLifetime, ip));
                }
            }
        }
        if mine {
            let way = std::net::UdpSocket::bind("[::]:0").and_then(|s| s.connect("[2400:3200::1]:53").and(s.local_addr())).ok()?.ip();
            return has.iter().max().filter(|_| !has.iter().any(|(_, ip)| *ip == way)).map(|(_, ip)| *ip);
        }
    }
    None
}
#[cfg(not(windows))]
pub fn six(_: Ipv4Addr) -> Option<Ipv6Addr> {
    None
}

#[cfg(windows)]
pub fn cards() -> Option<(Ipv4Addr, Vec<(Ipv4Addr, u8)>)> {
    use windows::Win32::{
        NetworkManagement::{
            IpHelper::{GetIfEntry2, IP_ADAPTER_ADDRESSES_LH, MIB_IF_ROW2},
            Ndis::IfOperStatusUp,
        },
        Networking::WinSock::{AF_INET, SOCKADDR_IN},
    };
    let room = table(AF_INET.0 as u32)?;
    let (mut best, mut all) = (None, vec![]);
    let mut next = room.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
    while let Some(a) = unsafe { next.as_ref() } {
        next = a.Next;
        let Some(first) = (unsafe { a.FirstUnicastAddress.as_ref() }) else { continue };
        if (first.Address.iSockaddrLength as usize) < size_of::<SOCKADDR_IN>() {
            continue;
        }
        let Some(sa) = (unsafe { first.Address.lpSockaddr.as_ref() }) else { continue };
        if sa.sa_family != AF_INET {
            continue;
        }
        let Some(sock) = (unsafe { (first.Address.lpSockaddr as *const SOCKADDR_IN).as_ref() }) else { continue };
        let ip = Ipv4Addr::from(unsafe { sock.sin_addr.S_un.S_addr }.to_ne_bytes());
        if a.OperStatus != IfOperStatusUp || made_up(ip) {
            continue;
        }
        let shared = ip.octets()[0] == 100 && ip.octets()[1] & 0xC0 == 64;
        all.push((ip, if shared { 10 } else { first.OnLinkPrefixLength }));
        if a.FirstGatewayAddress.is_null() {
            continue;
        }
        let mut row = MIB_IF_ROW2 { InterfaceLuid: a.Luid, ..Default::default() };
        let real = unsafe { GetIfEntry2(&mut row) }.is_ok() && row.InterfaceAndOperStatusFlags._bitfield & 1 == 1;
        let rank = (!real, a.Ipv4Metric);
        if best.is_none_or(|(r, _)| rank < r) {
            best = Some((rank, ip));
        }
    }
    let card = best.filter(|((virt, _), _)| !virt)?.1;
    all.retain(|(ip, _)| *ip != card);
    all.truncate(5);
    Some((card, all))
}
#[cfg(not(windows))]
pub fn cards() -> Option<(Ipv4Addr, Vec<(Ipv4Addr, u8)>)> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_answers() {
        let id = [7u8; 12];
        let mut d = vec![1, 1, 0, 20, 0x21, 0x12, 0xA4, 0x42];
        d.extend_from_slice(&id);
        d.extend_from_slice(&[0x80, 0x22, 0, 3, b'a', b'b', b'c', 0]);
        d.extend_from_slice(&[0, 0x20, 0, 8, 0, 1, 0x21 ^ 0x1F, 0x12 ^ 0x90, 0x21 ^ 203, 0x12 ^ 0, 0xA4 ^ 113, 0x42 ^ 2]);
        assert_eq!(mirrored(&d, &id), Some("203.0.113.2:8080".parse().unwrap()));
        assert_eq!(mirrored(&d, &[8; 12]), None);
        for n in 0..d.len() {
            mirrored(&d[..n], &id);
        }
    }

    #[test]
    fn invented_addresses_are_no_use() {
        assert!(made_up("198.18.0.1".parse().unwrap()) && made_up("198.19.3.4".parse().unwrap()));
        assert!(!made_up("198.20.0.1".parse().unwrap()) && !made_up("192.168.1.2".parse().unwrap()));
    }
}
